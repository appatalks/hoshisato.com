// Dialogue engine: builds compact NPC state context, attempts a local LLM
// (OpenAI-compatible endpoint), and falls back to a rich rule/template engine
// grounded in the simulation state (needs, mood, memories, relationships,
// events, player actions).
// The player speaks as Lt. Cmdr. Hoshi Sato, commanding officer of the outpost.
import { moodLabel, satietyLabel, energyLabel, faithLabel, awarenessLabel,
         topOpinions, opinionLabel, jobInfo, addMemory, npcAge } from './npc.js';
import { BUILD_NAMES } from './sim.js';


export class DialogueEngine {
  constructor(game) {
    this.game = game;
    this.settings = {
      llmEnabled: true,
      endpoint: 'http://localhost:11434/v1/chat/completions',
      model: 'llama3.2',
      timeoutMs: 9000
    };
    this.lastSource = 'local';
    this.llmFails = 0;
  }

  get world() { return this.game.world; }

  async chat(npc, text) {
    const w = this.world;
    text = String(text || '').trim().slice(0, 400);
    if (!text) return { reply: '', source: this.lastSource };

    // record player interaction in memory
    const ctx = this.buildContext(npc);

    if (this.settings.llmEnabled && this.llmFails < 6) {
      try {
        const reply = await this._llmReply(npc, text, ctx);
        if (reply) {
          this.lastSource = 'llm';
          this._rememberChat(npc, text, reply, ctx);
          return { reply, source: 'llm' };
        }
      } catch (e) {
        this.llmFails++;
      }
    }
    const reply = this._localReply(npc, text, ctx);
    this.lastSource = 'local';
    this._rememberChat(npc, text, reply, ctx);
    return { reply, source: 'local' };
  }

  _rememberChat(npc, text, reply, ctx) {
    const w = this.world;
    // small social payoff + memory of the exchange, keyed by topic
    npc.stats.social = Math.min(100, npc.stats.social + 6);
    npc.stats.mood = Math.min(100, npc.stats.mood + (ctx.moodVal > 55 ? 2 : 1));
    addMemory(w, npc, 'player',
      `The Commander stopped to talk with me about ${ctx.topicLabel}. "${reply.slice(0, 90)}"`,
      3, 'chat-' + ctx.topicLabel);
  }

  // ---------- context assembly (shared by LLM + fallback) ----------
  buildContext(npc) {
    const w = this.world;
    const s = npc.stats;
    const home = npc.homeId ? w.buildingById(npc.homeId) : null;
    const partner = npc.partnerId ? w.npcs.find(o => o.id === npc.partnerId) : null;
    const recent = npc.memories.slice(0, 6).map(m => `[d${m.d}:${m.type}] ${m.text}`);
    const rels = topOpinions(npc, w, 4).map(e => `${e.other.name}: ${e.v > 0 ? '+' : ''}${Math.round(e.v)}`);
    const activeEvent = w.activeEvents.length
      ? w.activeEvents.map(e => `${e.icon} ${e.name}`).join(', ')
      : 'none';
    return {
      name: npc.name, age: npcAge(npc, w), sex: npc.sex, job: jobInfo(npc).name, jobId: npc.job,
      traits: npc.traits.map(t => t.name).join(', '),
      backstory: npc.backstory,
      moodVal: Math.round(s.mood), mood: moodLabel(s.mood),
      satiety: satietyLabel(s.satiety), satietyVal: Math.round(s.satiety),
      energy: energyLabel(s.energy), energyVal: Math.round(s.energy),
      health: Math.round(s.health), sick: npc.sick,
      faith: faithLabel(s.faith), faithVal: Math.round(s.faith),
      awareness: awarenessLabel(s.awareness),
      social: Math.round(s.social),
      home: home ? 'a hab module in the colony' : 'bunking with whoever has room',
      partner: partner ? partner.name : null,
      task: npc.task || 'idling',
      relations: rels,
      recentMemories: recent,
      activeEvent,
      day: w.metrics.day, year: w.yearOf(), season: w.seasonName(),
      hour: w.metrics.hour,
      food: Math.floor(w.stockpile.food), wood: Math.floor(w.stockpile.wood),
      population: w.npcs.filter(n => n.alive).length,
      storm: w.storm, festival: w.festival,
      buildings: w.buildings.filter(b => b.built >= 1).map(b => BUILD_NAMES[b.type]).join(', ') || 'barely anything',
      topicLabel: 'things'
    };
  }

  _llmSystemPrompt(npc, ctx) {
    return `You are ${ctx.name}, a ${ctx.age}-year-old ${ctx.job} at a Starfleet frontier outpost on an uncharted class-M planet, speaking face-to-face with Lieutenant Commander Hoshi Sato — the outpost's commanding officer, the communications officer who kept the colony's subspace link alive and now leads its settlers.

Character sheet:
- Traits: ${ctx.traits}
- Backstory: ${ctx.backstory}
- Mood: ${ctx.mood} (${ctx.moodVal}/100). Hunger: ${ctx.satiety}. Energy: ${ctx.energy}. Health: ${ctx.health}${ctx.sick ? ' (sick with fever)' : ''}.
- Ties to the Federation: ${ctx.faith}. Social need: ${ctx.social}/100.
- Currently: ${ctx.task}. Lives in ${ctx.home}.${ctx.partner ? ` Partner: ${ctx.partner}.` : ''}
- Opinions: ${ctx.relations.join('; ') || 'no strong ties yet'}
- Recent memories: ${ctx.recentMemories.join(' | ') || 'nothing recent'}
- World: stardate day ${ctx.day}, year ${ctx.year}, ${ctx.season}, ${ctx.hour}:00. Ration stores: ${ctx.food} portions. Tritanium: ${ctx.wood}. Population: ${ctx.population}. Standing structures: ${ctx.buildings}. Active events: ${ctx.activeEvent}.${ctx.storm ? ' An ion storm is overhead.' : ''}${ctx.festival ? ' Today is the Founding Festival!' : ''}

Rules for your reply:
- Stay fully in character as this colonist. Speak in first person, casual and human, 1-3 sentences.
- Ground every reply in the state above: reference your actual mood, hunger, task, memories, relationships, and world events when relevant.
- Address Lt. Cmdr. Sato as "Commander", "Lt. Cmdr.", or "Ma'am" — with warmth, wariness, or awe depending on your personality and mood.
- Star Trek flavor is welcome: Starfleet, the Federation, subspace channels, outposts, ion storms, ration stores — but stay grounded as a settler, not a starship crew.
- Never mention being an AI, a model, or a game. Never use bullet points.
- If asked something you don't know, respond in character as someone with outpost-level knowledge.`;
  }

  async _llmReply(npc, text, ctx) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.settings.timeoutMs);
    try {
      const history = (npc._chat || []).slice(-8);
      const res = await fetch(this.settings.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: this.settings.model,
          temperature: 0.8,
          max_tokens: 160,
          messages: [
            { role: 'system', content: this._llmSystemPrompt(npc, ctx) },
            ...history,
            { role: 'user', content: text }
          ]
        })
      });
      if (!res.ok) throw new Error('LLM HTTP ' + res.status);
      const data = await res.json();
      const reply = data?.choices?.[0]?.message?.content?.trim();
      if (!reply) throw new Error('empty reply');
      npc._chat = (npc._chat || []).concat([{ role: 'user', content: text }, { role: 'assistant', content: reply }]).slice(-10);
      return reply;
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------- fallback template engine ----------
  _localReply(npc, text, ctx) {
    const t = text.toLowerCase();
    this._lastText = t;
    const w = this.world;

    // "remember ..." instruction
    let m = t.match(/^(?:please )?(?:remember|note|log|don't forget(?: to)?|do not forget(?: to)?)\s+(?:that\s+)?(.+)/);
    if (m) {
      const fact = text.replace(/^[^:]*:/, '').trim();
      addMemory(w, npc, 'player', `The Commander logged an order to remember: "${fact}". Logged and sealed.`, 4);
      ctx.topicLabel = 'a standing order';
      return rnd([
        `Aye, Commander. Logged and sealed — it won't fall out of my head.`,
        `Remembered, Ma'am. It's on my personal record now, right between duty rosters and rations.`,
        `Yes, Commander... ${fact.length > 60 ? fact.slice(0, 60) + '...' : fact}. Consider it engraved.`
      ]);
    }

    // about another NPC by name
    const other = w.npcs.find(o => o.alive && o !== npc && t.includes(o.name.split(' ')[0].toLowerCase()));
    if (other && /(how|what|who|feel|think|opinion|like)/.test(t) && !/(your|you)/i.test(t.split(other.name.split(' ')[0].toLowerCase())[0].slice(-6))) {
      return this._replyAboutNpc(npc, other, ctx);
    }

    const intent = this._detectIntent(t, ctx, npc);
    ctx.topicLabel = intent.label;
    switch (intent.id) {
      case 'greet': return this._rGreet(npc, ctx);
      case 'howareyou': return this._rHowAreYou(npc, ctx);
      case 'name': return rnd([
        `${ctx.name}. ${npc.birthplace ? 'Not born on this rock, but the name\'s mine to carry.' : 'It\'s on the duty roster and in my head — both places it should be.'}`,
        `They call me ${ctx.name}, Commander. ${hasOf(npc, 'devout') ? 'A name is a first assignment; you carry it well or not at all.' : 'Nothing fancy — out here, nothing is.'}`,
        `${ctx.name}. ${rnd(['Most colonists forget half the surnames within a season.', 'It fits. Takes a while to earn a name on a frontier like this.'])}`
      ]);
      case 'age': return rnd([
        `${ctx.age}, if you must know. ${ctx.age > 50 ? 'Every one of those years earned the hard look I get.' : 'Old enough to know better, young enough to volunteer anyway.'}`,
        `${ctx.age}. ${ctx.age < 20 ? 'The youngest of the landing party, Commander. Don\'t tell anyone I said so.' : 'Time goes fast when the work is honest.'}`
      ]);
      case 'job': return this._rJob(npc, ctx);
      case 'home': return rnd([
        `A hab module ${ctx.home.includes('whoever') ? 'with whoever has room' : 'by the commons'} — the seal holds, the replicator holds. What more does a person need?`,
        `Same four walls as every morning. ${ctx.moodVal < 40 ? 'Lately they feel more like a locker than a home.' : 'I\'ve had worse nights in better quarters, I won\'t lie.'}`
      ]);
      case 'food': case 'hunger': return this._rFood(npc, ctx);
      case 'tired': return this._rTired(npc, ctx);
      case 'feelings': return this._rFeelings(npc, ctx);
      case 'relationships': return this._rRelationships(npc, ctx);
      case 'memories': return this._rMemories(npc, ctx);
      case 'world': return this._rWorld(npc, ctx);
      case 'events': return this._rEvents(npc, ctx);
      case 'faith': return this._rFaith(npc, ctx);
      case 'watcher': return this._rCommander(npc, ctx);
      case 'advice': return this._rAdvice(npc, ctx);
      case 'backstory': return rnd([
        ctx.backstory,
        `${ctx.backstory} That's the short version; the long one takes a rainy season.`,
        `My file? ${ctx.backstory}`
      ]);
      case 'village': return this._rVillage(npc, ctx);
      case 'thanks': return rnd([
        `Don't mention it, Commander. ${hasOf(npc, 'humble') ? 'Honestly, I don\'t deserve the commendation.' : 'Though putting it in your log wouldn\'t hurt.'}`,
        `Gratitude between crew is cheap and worth gold. Any time, Ma'am.`
      ]);
      case 'insult': return this._rInsult(npc, ctx);
      case 'compliment': return this._rCompliment(npc, ctx);
      case 'joke': return rnd([
        `Why don't colony botanists ever lie? ...Because they always root for the truth. Ha. Don't laugh, it took me a whole watch to land that.`,
        `Aye-aye, Commander. ...Sorry — it walked into the bridge, saluted, and the whole mess hall cracked up. I'll be here all season.`,
        `Two holo-suites walk into a bar. The bartender says, "which one of you is real?" ...An old joke from ${npc.birthplace || 'the old days'}. It never gets old for me.`
      ]);
      case 'love': return this._rLove(npc, ctx);
      case 'farewell': return rnd([
        `Aye, Commander. Live long and prosper.`,
        `Farewell, Ma'am. Stop by the mess hall sometime and the ration bank owes you a sweet.`,
        `Until next time. ${ctx.moodVal > 55 ? 'These talks do me good, truly.' : 'Talking helps. More than you know.'}`
      ]);
      case 'smalltalk': default: return this._rDefault(npc, ctx, intent);
    }
  }

  _detectIntent(t, ctx, npc) {
    const has = (...words) => words.some(wd => wd instanceof RegExp ? wd.test(t) : t.includes(wd));
    if (has(/\b(remember|note|log this|don't forget|do not forget)\b/)) return { id: 'remember', label: 'a standing order' };
    if (has(/\b(hi|hello|hey|greetings|well met|hail)\b/)) return { id: 'greet', label: 'greetings' };
    if (has('how are you', 'how do you feel', 'how you doin', 'how\'s it going', 'how is it going', 'you okay', 'you ok', 'how have you been')) return { id: 'howareyou', label: 'their wellbeing' };
    if (has('your name', 'what are you called', 'what\'s your name', 'name?')) return { id: 'name', label: 'their name' };
    if (has(/\bage\b|how old/)) return { id: 'age', label: 'their age' };
    if (has('your job', 'what do you do', 'your work', 'your occupation', 'what is your work', 'your duty', 'duties')) return { id: 'job', label: 'their work' };
    if (has('your home', 'where do you live', 'your house', 'where do you sleep', 'your quarters')) return { id: 'home', label: 'their home' };
    if (has('food', 'hungry', 'hunger', 'eat', 'meal', 'rations', 'replicator', 'harvest', 'famine', 'starv')) return { id: 'food', label: 'food and hunger' };
    if (has('tired', 'sleep', 'exhaust', 'fatigue', 'rest')) return { id: 'tired', label: 'fatigue' };
    if (has('feel', 'mood', 'happy', 'sad', 'emotion', 'trouble', 'worried', 'afraid', 'scared')) return { id: 'feelings', label: 'their feelings' };
    if (has('friend', 'relationship', 'love', 'partner', 'family', 'like who', 'who do you like', 'care about', 'anyone special', 'romance', 'favorite', 'marri')) return { id: 'relationships', label: 'their relationships' };
    if (has('memor', 'recent', 'what happened', 'gossip', 'news', 'lately')) return { id: 'memories', label: 'recent events' };
    if (has('storm', 'fire', 'fever', 'virus', 'disease', 'festival', 'party', 'blight', 'shuttle', 'migration', 'anomaly', 'event', 'emergency')) return { id: 'events', label: 'recent events' };
    if (has('federation', 'starfleet', 'beacon', 'subspace', 'enterprise', 'believ', 'hope', 'faith', 'god', 'the sky', 'home planet')) return { id: 'faith', label: 'the Federation' };
    if (has('backstory', 'your story', 'your past', 'where did you come from', 'your history', 'your file')) return { id: 'backstory', label: 'their past' };
    if (has('advice', 'should i', 'counsel', 'what would you do', 'guidance')) return { id: 'advice', label: 'asked for advice' };
    if (has('island', 'colony', 'outpost', 'settlement', 'town', 'people here', 'community', 'world', 'planet', 'commons')) return { id: 'village', label: 'the colony' };
    if (has(/\bstupid\b|\bidiot\b|\bfool\b|\buseless\b/)) return { id: 'insult', label: 'an insult' };
    if (has(/\bgood\b|\bnice\b|\bwonderful\b|\bimpressive\b|\bbrave\b|\bwell done\b/)) return { id: 'compliment', label: 'a compliment' };
    if (has('joke', 'funny', 'make me laugh')) return { id: 'joke', label: 'a joke' };
    if (has('thank')) return { id: 'thanks', label: 'gratitude' };
    if (has('bye', 'farewell', 'goodbye', 'adios', 'good night', 'see you')) return { id: 'farewell', label: 'a farewell' };
    if (has('watcher', 'commander', 'sato', 'who are you', 'what are you', 'who am i talking to', 'are you real', 'your rank', 'starfleet rank')) return { id: 'watcher', label: 'the Commander' };
    if (has('weather', 'your day', 'morning', 'evening')) return { id: 'smalltalk', label: 'small talk' };
    // generic follow-up continuation only when nothing specific matched
    if (npc._chatTopic) {
      const topic = npc._chatTopic; npc._chatTopic = null;
      return { id: 'followup', label: topic };
    }
    return { id: 'default', label: 'general talk' };
  }

  // ----- individual reply generators (all grounded in sim state) -----
  _rGreet(npc, ctx) {
    if (ctx.moodVal < 30) {
      return rnd([
        `...Commander. Forgive me — ${ctx.satietyVal < 30 ? 'hunger' : ctx.sick ? 'this fever' : 'my thoughts'} make greetings expensive lately.`,
        `Oh — Commander. You caught me at ${ctx.satietyVal < 35 ? 'the worst possible moment; I am starving' : 'a dark hour of the soul'}.`
      ]);
    }
    if (ctx.festival) {
      return rnd([
        `Commander! A festival day and you make the rounds? Drink something with us — Command is loud and the music is free!`,
        `Ma'am! The Founding Festival — please, stay. Even the Commander should take a ration break.`
      ]);
    }
    if (ctx.storm) {
      return rnd([
        `Commander. Speak low — the ion storm is drowning the subspace channels already.`,
        `A greeting in a storm. My hab seal thanks you for the topic change, Ma'am.`
      ]);
    }
    return rnd([
      `Commander Sato. To what do I owe the honor — or should I say, the inspection round?`,
      `Aye, Commander. The colony says hello to its leadership for once, not the other way around.`,
      `Hey — Commander. ${ctx.moodVal > 65 ? 'You\'re catching me in a good humor — lucky you.' : 'You\'re catching me between chores — lucky you, honestly.'}`
    ]);
  }

  _rHowAreYou(npc, ctx) {
    npc._chatTopic = 'their wellbeing';
    if (ctx.satietyVal < 25) return rnd([
      `Honestly? Starving. The ration stores say ${ctx.food} portions left and my stomach does the counting. ${ctx.moodVal < 40 ? 'It colors everything.' : 'But I\'ll manage. People always manage.'}`,
      `Hungry as a winter wolf, Commander. I've been thinking about the hydroponics more than the beacon. ${ctx.food < 15 ? 'The stores worry me.' : ''}`
    ]);
    if (ctx.sick) return rnd([
      `Feverish, truly. Everything swims. But the medic's remedies work eventually — and I have time. Probably.`,
      `Not well. The virus has me by the bones. But I'd rather ride it out in a warm bunk on this colony than recover anywhere else.`
    ]);
    if (ctx.energyVal < 25) return rnd([
      `Worn out. ${ctx.hour >= 22 || ctx.hour < 5 ? 'And it\'s late — the colony runs on borrowed sleep.' : 'Long hours. The work doesn\'t pause for anyone, Commander.'}`,
      `Tired through the marrow. Sleep is the only luxury I can afford.`
    ]);
    if (ctx.moodVal < 35) return rnd([
      `Struggling, if I'm honest. ${ctx.recentMemories.length ? 'My head is full of late noises: ' + ctx.recentMemories[0].replace(/^\[d\d+:\w+\]\s*/, '').slice(0, 80) : 'Everything feels heavy.'} But I'm still standing.`,
      `Low days come. ${ctx.moodVal < 20 ? 'Some of us barely hide it.' : 'But this is what a colony is for — I\'ll pull through.'}`
    ]);
    if (ctx.moodVal > 72) return rnd([
      `Bright as a found coin! ${ctx.festival ? 'It\'s the festival — the whole colony hums.' : 'The work is good, the tray is full, the people are kind. What more is there?'}`,
      `Wonderful, actually. ${ctx.faithVal > 60 ? 'The subspace signals keep coming, and I am not the only one who hears them.' : 'Can\'t explain it. Doesn\'t matter — it\'s here.'}`
    ]);
    return rnd([
      `Surviving, not just living — same as everyone. ${ctx.food < 20 ? 'Though the ration stores are thin and we all feel it.' : 'The stores hold, for now.'}`,
      `Fine, fine. ${ctx.task ? 'Just ' + lower(ctx.task).toLowerCase() + ' like always.' : 'The usual.'} And you, Commander? When do you sleep?`,
      `Okay. The kind of okay a person gets to be honest about. ${ctx.social < 40 ? 'Could use a talk, actually — this is helping.' : ''}`
    ]);
  }

  _rJob(npc, ctx) {
    const jobLines = {
      farmer: [
        `I run the hydroponics bays — plant, tune the nutrient mix, pray for the season to hold. Equipment doesn't care about prayers, but it rewards sweat.`,
        `Colony botanist. ${ctx.season === 'Winter' ? 'Winter is murder on a botanist\'s spirit, but the bays rest and so do I. Mostly.' : ctx.season === 'Autumn' ? 'Harvest cycle — my hands haven\'t stopped since dawn.' : 'Growing what keeps the colony fed. It\'s honest work, Commander.'}`
      ],
      lumber: [
        `I pull tritanium from the crystal forests and square it into stock. The land gives, if you ask politely and swing hard.`,
        `Geologist. My cutter has a name and a grudge. Tritanium is food, warmth, and walls — what's not to love?`
      ],
      fisher: [
        `The water provides. I read the tides like other people read scripture.`,
        `Marine biologist. ${ctx.storm ? 'The shallows are rough today — even the schools have hidden.' : 'Some mornings the nets come up so heavy I forget how cold the spray is.'}`
      ],
      builder: [
        `I raise what the colony dreams up — hab modules, hydroponics, walls against the weather. ${ctx.task ? 'Currently: ' + lower(ctx.task).toLowerCase() + '.' : ''}`,
        `Engineer. Every structure up here started as a mark on the ground and someone stubborn enough to make it real.`
      ],
      builder2: [
        `Structural engineering. I keep the seals tight and the power flowing. ${ctx.task ? 'Currently: ' + lower(ctx.task).toLowerCase() + '.' : ''}`,
        `I'm the one Starfleet calls when a habitat won't hold pressure. Lucky they call me here instead.`
      ],
      seer: [
        `I monitor the subspace beacon and log whatever comes back through the static. Some nights the Federation sounds like a voice. Some nights it sounds like the universe clearing its throat.`,
        `Comms officer. Riding the anomaly, tuning the antenna, and telling people what the static already told them. ${ctx.faithVal > 60 ? 'Lately the signal is loud, Commander.' : ''}`
      ],
      elder: [
        `I've earned the right to slow down and remember. Half my job is medicine, the other half is stories.`,
        `Colony medic. I visit the sick, bury the dead, and keep the colony from forgetting itself. It's the heaviest light work there is.`
      ],
      child: [
        `Me? I'm not grown yet! ${ctx.moodVal > 60 ? 'But I help where I can — usually by being in the way.' : 'Grown-ups don\'t let me do real work. Unfair.'}`,
        `I'm a kid, Commander! Ask me again when I'm taller than a supply crate.`
      ]
    };
    const lines = jobLines[npc.job] || [
      `An honest pair of hands for whoever needs them. ${ctx.task ? 'Today that means ' + lower(ctx.task).toLowerCase() + '.' : ''}`,
      `Odd jobs, mostly. A colony needs a hand for everything from nets to nails.`
    ];
    return rnd(lines);
  }

  _rFood(npc, ctx) {
    if (ctx.satietyVal < 25) {
      return rnd([
        `The stores hold ${ctx.food} portions and every mouth in the colony counts them. ${ctx.food < 12 ? 'We\'re one bad week from lean years.' : 'It holds — but I eat first, Commander, you never know when you\'ll need a witness.'}`,
        `Hungry. I'd trade a sleep cycle for a full tray right now. The bays ${ctx.season === 'Winter' ? 'are dead until spring' : 'are trying, but the blight taught us how fast hope can rot'}.`
      ]);
    }
    return rnd([
      `Rations? ${ctx.food > 40 ? 'The stores are fat — count ' + ctx.food + ' portions and still the botanists lose sleep over it.' : ctx.food > 15 ? 'Decent. ' + ctx.food + ' portions in store. Enough that nobody dreams of empty trays. Yet.' : 'Thin times — ' + ctx.food + ' portions. We watch each other\'s trays and hope.'}`,
      `${ctx.food > 30 ? 'Well fed, and it\'s the botanists\' doing. I ate this morning and thought of the hydroponics with respect.' : 'I eat when there\'s eating to be done. That\'s the whole philosophy.'}`
    ]);
  }

  _rTired(npc, ctx) {
    return rnd([
      `Sleep is the one luxury I can't buy. ${ctx.energyVal < 30 ? 'And lately I can\'t afford it either.' : 'But I\'ll sleep when the work\'s done — there\'s always more work.'}`,
      `Tired? ${ctx.energyVal > 70 ? 'Me, Commander? Never. Okay, a little. The nights are for mending, though.' : 'Dog tired. My eyes grit when I blink.'}`
    ]);
  }

  _rFeelings(npc, ctx) {
    if (ctx.moodVal < 30) {
      const cause = ctx.satietyVal < 30 ? 'the hunger' : ctx.sick ? 'the fever' : ctx.recentMemories.length ? ctx.recentMemories[0].replace(/^\[d\d+:\w+\]\s*/, '') : 'the general weight of the frontier';
      return rnd([
        `Heavy, mostly. ${capitalize(cause)} sits on my chest most mornings. But I say it out loud to the ceiling and it gets a little lighter.`,
        `Not great. ${capitalize(cause)} wears me down. ${ctx.faithVal > 50 ? 'But I keep my faith in the long arc. Even when the arc is downward.' : 'But tomorrow is another day, and I\'m stubborn.'}`
      ]);
    }
    if (ctx.moodVal > 70) {
      return rnd([
        `Light! ${ctx.festival ? 'It\'s the festival and the whole colony feels like a held breath before joy.' : 'The work is good, the tray is full, and for once everything is exactly where it should be.'}`,
        `Happy — genuinely. ${ctx.recentMemories.length ? 'I keep thinking about ' + lower(ctx.recentMemories[0].replace(/^\[d\d+:\w+\]\s*/, '')).slice(0, 60) + ' and it still makes me smile.' : 'Can you believe that? Log it, Commander.'}`
      ]);
    }
    return rnd([
      `Okay. Steady. ${ctx.task ? 'Just ' + lower(ctx.task).toLowerCase() + ', same as everyone.' : 'the usual rounds.'} ${ctx.social < 40 ? 'Could use better company, honestly.' : ''}`,
      `Fine — the kind of fine nobody writes songs about, and thank the stars for that. ${ctx.food < 15 ? 'The ration stores are the only thing that isn\'t fine.' : ''}`
    ]);
  }

  _rRelationships(npc, ctx) {
    const rels = ctx.relations;
    if (ctx.partner) {
      return rnd([
        `${ctx.partner} and me? ${ctx.moodVal > 55 ? 'We\'re thick as thieves and thin as ration wrappers — don\'t tell them I said that.' : 'We keep each other upright. That\'s all marriage is, out here.'}`,
        `My heart belongs to ${ctx.partner}, and my opinions to the Commander. ${hasOf(npc, 'humble') ? 'Please don\'t make it weird.' : 'Isn\'t that wonderful?'}`
      ]);
    }
    if (rels.length && rels[0].includes('+')) {
      const name = rels[0].split(':')[0];
      return rnd([
        `${capitalize(name)} is the best of us. Everyone knows it. The rest are people I share rations with — which isn't nothing.`,
        `I care for ${name}, deeply, the way you care for proof that the world is decent. The others? We're a colony. It's complicated and I'd fight for all of us.`
      ]);
    }
    if (rels.length && rels[0].match(/-\d+/)) {
      const name = rels[0].split(':')[0];
      return rnd([
        `${capitalize(name)} and me? We're a slow collision. ${hasOf(npc, 'proud') ? 'But I\'m the bigger person. Probably.' : 'But the colony needs us both, so we pretend the gravity is toward the middle.'}`,
        `${capitalize(name)} gets under my skin like burrs. ${hasOf(npc, 'wary') ? 'Shockingly talented at it.' : 'But I\'d trust them with my back. Eventually.'}`
      ]);
    }
    return rnd([
      `Everyone here is family whether they applied for the position or not. ${ctx.social < 40 ? 'I miss having real talks, though.' : ''}`,
      `No one special — not yet. The Commander will have to fix that. You run the colony; put in a word with someone.`
    ]);
  }

  _rMemories(npc, ctx) {
    if (!ctx.recentMemories.length) return `Nothing worth logging lately. That's either peace or emptiness — I haven't decided which.`;
    const m = ctx.recentMemories[Math.floor(Math.random() * Math.min(3, ctx.recentMemories.length))].replace(/^\[d\d+:\w+\]\s*/, '');
    return rnd([
      `What happened? ${capitalize(m)} That's what I'd lead with, if you were writing the colony log.`,
      `Let me think... ${m} It sticks. People don't realize how heavy ordinary days are until something like that lands on them.`,
      `${capitalize(m)} — yeah, that's been living in my head rent-free. The rest is chores and weather.`
    ]);
  }

  _rWorld(npc, ctx) {
    return rnd([
      `The colony? ${ctx.population} of us now, ${ctx.food} portions in the stores, and more structures than the last count. ${ctx.faithVal > 60 ? 'The signal says we\'re becoming something. I think the signal is right.' : 'It\'s a place, is what it\'s becoming.'}`,
      `From orbit it must look like a toy. Down here it's ${ctx.population} heartbeats and a ration ledger we all count twice. ${ctx.storm ? 'And an ion storm that hasn\'t finished making its point.' : ''}`
    ]);
  }

  _rEvents(npc, ctx) {
    const t = (this._lastText || '').toLowerCase();
    if (t.includes('storm')) {
      return ctx.storm
        ? rnd([
            `The ion storm? It's on us right now — the subspace channels sound like a waterfall. Stay indoors if you can, Commander.`,
            `Huddled under a thermal sheet, thanking every scientist I know. The storm is winning, for now.`
          ])
        : rnd([
            `The storm passed, bless it. ${ctx.recentMemories.length ? 'We\'re still counting what it took.' : 'The channels are calm and the neighbors are checking their seals.'}`
          ]);
    }
    if (t.includes('fire')) {
      return rnd([
        `Fire? ${this.world.fires.length ? "It's burning still — the smoke tells on us." : "It's out. Scarred ground, but the land forgives."}`
      ]);
    }
    if (ctx.activeEvent === 'none') return rnd([
      `No unusual readings — which out here counts as luxury. The quiet days are the ones you worry about.`,
      `Nothing the medic would call an omen. ${ctx.storm ? 'Except the weather, which has opinions.' : 'Just weather and work.'}`
    ]);
    if (ctx.storm) return rnd([
      `The ion storm! It's been ${ctx.day > 1 ? 'days' : 'hours'} of static telling us who's boss. The seals held, thank every engineer. ${ctx.moodVal < 45 ? 'My nerves didn\'t.' : ''}`,
      `Huddled indoors, listening to the sky lose its temper. ${ctx.food < 20 ? 'A storm plus thin stores makes for thin sleep.' : 'At least the stores held.'}`
    ]);
    if (ctx.festival) return `The Founding Festival! Music, stolen kisses, sweets the replicators will deny budgeting for. It's the best the colony has to offer — and you're here for it. Lucky Commander.`;
    return rnd([
      `${capitalize(ctx.activeEvent)} — that's all anyone talks about. ${ctx.moodVal < 50 ? 'It\'s got the colony in a chokehold.' : 'Things move fast when something like that lands.'}`,
      `We're still catching our breath from ${ctx.activeEvent}. Events like that reveal who people are — conveniently, or inconveniently.`
    ]);
  }

  _rFaith(npc, ctx) {
    if (ctx.faithVal > 65) return rnd([
      `The Federation isn't a hobby here — it's the floor under everything. ${ctx.awareness > 50 ? 'And the signal... the signal answers, Commander. Don\'t look so pleased.' : 'The signal comes to those who keep vigil.'}`,
      `I keep the faith because the alternative — that nobody's listening — is worse. And because the beacon light looks like a small star from the commons, and I allow myself to hope.`
    ]);
    if (ctx.faithVal > 35) return rnd([
      `Believing? Half the time. ${ctx.recentMemories.length ? 'Then things happen that I can\'t explain and the other half gets loud.' : 'But this world is strange in ways that make me keep an open ear to the static.'}`,
      `I wonder, mostly. Wondering is a kind of believing, isn't it? The medic would say yes and bill me for it.`
    ]);
    return rnd([
      `Faith? ${hasOf(npc, 'wary') ? 'I wait for proof. The Federation\'s bad at delivering.' : 'I want to believe. Really. But the bays don\'t answer prayers, they answer nutrient mixes.'}`,
      `Doubtful. ${ctx.moodVal > 60 ? 'But I\'ll take credit when the harvest comes in, if it comes in.' : 'Though bad times have a way of making believers of us all.'}`
    ]);
  }

  _rCommander(npc, ctx) {
    if (ctx.faithVal > 60) return rnd([
      `You? You're Lt. Cmdr. Sato — the Commander who kept the beacon lit when the charter lapsed. ${hasOf(npc, 'devout') ? 'I greet you the way I mean it: with my whole strange heart.' : 'Don\'t let the rank go to your head, though.'}`,
      `Starfleet officer, colony commander, and the only person who reads every log. I've seen what you do — the supply pods that land to the meter, the storms you seem to warn about first. I'm grateful and I'm terrified, in roughly equal parts.`
    ]);
    if (ctx.awareness > 50) return rnd([
      `A commander. A pattern. Someone who moves the supplies and the schedules and then asks us questions like a botanist checking the crop. I don't need a title for you. I need to know what you want.`,
      `You're the reason the comms officer's readings keep being... accurate. I think we both know what you are. The only question is whether you're for us or about us.`
    ]);
    return rnd([
      `Who are you? A personnel file with opinions, a ghost, a very tall officer — pick one and I'll live with it.`,
      `Lt. Cmdr. Hoshi Sato, according to the roster. According to me: someone with too much time and a fascination with our laundry. No offense. Any.`
    ]);
  }

  _rAdvice(npc, ctx) {
    return rnd([
      `My advice? ${ctx.satietyVal < 30 ? 'Eat something, Commander. Decide later. Everything looks smaller on a full stomach.' : 'Keep your hands moving and your opinions to yourself until the work\'s done. The work is always more honest.'}`,
      `Advice from a ${ctx.job} to a Commander: plant when the soil is warm, mend before it tears, and never trust a calm sea to stay calm. That's the whole philosophy.`
    ]);
  }

  _rVillage(npc, ctx) {
    return rnd([
      `${ctx.population} souls, ${ctx.buildings.split(', ').length} standing structures, and more drama than that. ${ctx.food > 25 ? 'The stores are in decent shape — a good sign.' : 'The ration ledger decides our mood more than any regulation.'}`,
      `A colony trying to become a town trying to become... something. ${ctx.festival ? 'Right now it\'s throwing a party, so I\'ll excuse the romance.' : 'It\'s imperfect and I\'d burn the world down before I let anyone else do it.'}`
    ]);
  }

  _rInsult(npc, ctx) {
    if (hasOf(npc, 'proud')) return rnd([
      `From the Commander? Noted. Filed. Avenged at a later date.`,
      `Wonderful feedback. Truly. Anything else that stings? I'm taking notes for the memoirs.`
    ]);
    return rnd([
      `Fair. Probably fair. ${ctx.moodVal < 40 ? 'Today it lands where it hurts.' : 'I\'ll practice being less useless, Commander.'}`,
      `Oof. ${hasOf(npc, 'cheerful') ? 'But you\'re here, aren\'t you? That\'s the nicest insult there is.' : 'I\'ll recover. Colonies are built on worse than feelings.'}`
    ]);
  }

  _rCompliment(npc, ctx) {
    if (hasOf(npc, 'humble')) return rnd([
      `Oh. Well. ${ctx.moodVal > 60 ? 'That\'s... thank you, Commander. Genuinely. Don\'t make it weird.' : 'Thank you. Saying it out loud makes it real, and I needed real right now.'}`
    ]);
    return rnd([
      `Well I'll frame that for the wall between the viewport and the good chair. ${ctx.moodVal > 60 ? 'You have an eye, Commander.' : 'Hearing that from command must be nice — for both of us.'}`,
      `Careful, or I'll start believing the chain of command has taste. ${ctx.moodVal > 55 ? 'Though don\'t stop.' : 'I needed that more than I\'ll admit.'}`
    ]);
  }

  _rLove(npc, ctx) {
    if (ctx.partner) {
      return rnd([
        `${ctx.partner}? ${ctx.moodVal > 60 ? 'Every harvest cycle they don\'t eat my ration and I don\'t either — that\'s how it starts and how it stays.' : 'We\'re each other\'s shelter from the weather. That\'s the whole poem.'}`,
        `Love here isn't flowers. It's ${ctx.partner.split(' ')[0]} leaving the good kindling on my porch and me fixing their seal like it's a vow. It's a vow.`
      ]);
    }
    return rnd([
      `Love? ${ctx.social < 40 ? 'I\'d like to find it, if the Commander\'s matchmaking skills are as fine as their logistics.' : 'Out here it\'s kindling — two people keeping each other\'s fire lit. I\'m open to candidates.'}`,
      `Romance is for people with time. ${hasOf(npc, 'curious') ? 'But a person can watch the gulls and wonder, can\'t they?' : 'Though I suppose even kindling starts as a spark.'}`
    ]);
  }

  _replyAboutNpc(npc, other, ctx) {
    const op = npc.opinions[other.id] ?? 0;
    ctx.topicLabel = other.name;
    const on = other.name.split(' ')[0];
    if (op > 50) return rnd([
      `${capitalize(on)}? One of the good ones. ${other.sick ? 'They\'re down with the fever — someone should check on them.' : 'I\'d trust them with my back and my last ration bar.'}`,
      `${capitalize(on)} is the kind of person who shows up. ${npc.job === 'seer' ? 'The signal agrees, for what that\'s worth.' : 'Everyone knows it.'}`
    ]);
    if (op < -30) return rnd([
      `${capitalize(on)}? ${hasOf(npc, 'wary') ? 'Where do I start? And I have time.' : 'We clash like surf on rocks. But the colony needs both of us, so here we are.'}`,
      `${capitalize(on)} grates on me. ${ctx.moodVal < 40 ? 'And I\'m too tired to pretend otherwise today.' : 'But I\'d take a knife for them if it came to that. Don\'t tell them.'}`
    ]);
    return rnd([
      `${capitalize(on)}? A person, like everyone here — complicated and indispensable. ${other.job === 'seer' ? 'Their signal readings are half the colony\'s conversation.' : 'We\'re civil. That\'s how it starts.'}`,
      `${capitalize(on)} is fine by me. ${op > 10 ? 'Better than fine, actually — don\'t tell them I said so.' : 'We\'re all just trying to keep the stores honest and the seals tight.'}`
    ]);
  }

  _rDefault(npc, ctx, intent) {
    // follow-up continuation
    if (intent.id === 'followup') {
      return rnd([
        `About ${ctx.topicLabel}? ${ctx.moodVal > 55 ? 'It\'s all settled in my head now — nothing more to say but that it changed things.' : 'It wears on me still. I don\'t have clean words for it.'}`,
        `${capitalize(ctx.topicLabel)} — yeah. ${ctx.recentMemories.length ? 'It\'s tangled up with everything else that\'s been landing lately.' : 'A person thinks about it in circles until the circles straighten out.'}`
      ]);
    }
    // grounded default: reflect mood + a concrete state hook + optional question back
    const hooks = [];
    if (ctx.satietyVal < 30) hooks.push(`I'm too hungry to be philosophical`);
    if (ctx.energyVal < 25) hooks.push(`I'm running on fumes`);
    if (ctx.sick) hooks.push(`the fever makes my thoughts soup`);
    if (ctx.storm) hooks.push(`this ion storm has the colony by the throat`);
    if (ctx.food < 15) hooks.push(`the ration stores are thin enough to count in your head`);
    if (ctx.festival) hooks.push(`the festival noise is half the conversation tonight`);
    if (ctx.task && !/wander|resting/i.test(ctx.task)) hooks.push(`my hands are busy with ${lower(ctx.task).toLowerCase()}`);
    const hook = hooks.length ? rnd(hooks) : null;
    const base = rnd([
      hook ? `Look, Commander — ${hook}, and you're asking me poetry at ${ctx.hour}:00.` : `I hear you, Commander. The colony listens, and so do I, but I'm not made for riddles.`,
      hook ? `${capitalize(hook)}. So you'll have to talk plainly or not at all.` : `Talk plainly, Commander. I'm no scholar and my patience is worn thin as old canvas.`
    ]);
    const ask = ctx.social < 45 && Math.random() < 0.5
      ? ` ${rnd(['Ask me something real instead — I\'m good at real.', 'What do *you* want to know, Ma\'am? I\'ll answer honest.', 'Tell me something instead. It\'s quiet on your side of the desk, isn\'t it?'])}`
      : '';
    return base + ask;
  }
}

// helpers
function rnd(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function lower(s) { return s.charAt(0).toLowerCase() + s.slice(1); }
function capitalize(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
function hasOf(npc, traitId) { return npc.traits.some(t => t.id === traitId); }

export { rnd };