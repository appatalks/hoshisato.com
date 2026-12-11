// World events: definitions, selection, and lifecycle hooks. Starfleet frontier flavor.
// Each event: { id, name, icon, desc, duration (days), weight, minDay, onStart, onEnd, onDay }

export const EVENTS = {
  storm: {
    id: 'storm', name: 'Ion Storm', icon: '🌩️', duration: 2, weight: 12, minDay: 3,
    desc: 'The ionosphere churns. The colony hunkers down.',
    onStart(sim) {
      sim.world.storm = true;
      sim.rememberAll('event', 'An ion storm swept in. The sky crackled and the subspace channels went to static.', 3);
      sim.world.addLog('An ion storm sweeps over the colony. Work moves indoors.', 'event');
    },
    onDay(sim) {
      for (const n of sim.world.npcs) if (n.alive) n.stats.mood -= sim.rng.range(1, 4);
      if (sim.rng.chance(0.3)) {
        const spot = sim.pickRandomBerryTile();
        if (spot) { spot.berry = Math.max(0, spot.berry - 2); }
      }
    },
    onEnd(sim) {
      sim.world.storm = false;
      sim.rememberAll('event', 'The ion storm passed. Everyone breathed a collective sigh of relief.', 2);
      sim.world.addLog('The ion storm passes. Subspace channels clear.', 'event');
    }
  },

  blight: {
    id: 'blight', name: 'Hydroponic Blight', icon: '🥀', duration: 1, weight: 9, minDay: 6,
    desc: 'A gray rot creeps through the hydroponics bays.',
    onStart(sim) {
      sim.world.blightNext = true;
      sim.rememberAll('event', 'A blight touched the hydroponics. Botanists walk the bays in silence.', 3);
      sim.world.addLog('Blight spreads through the hydroponics bays. This cycle may fail.', 'event');
    },
    onEnd() {}
  },

  disease: {
    id: 'disease', name: 'Viral Outbreak', icon: '🤒', duration: 5, weight: 8, minDay: 8,
    desc: 'An unfamiliar virus moves through the habitat modules.',
    onStart(sim) {
      const n = sim.rng.int(2, Math.min(5, sim.world.npcs.length));
      const victims = sim.rng.shuffle(sim.world.npcs.filter(x => x.alive && !x.sick)).slice(0, n);
      for (const v of victims) {
        v.sick = true; v.sickDays = 0;
        sim.addMemory(v, 'event', 'A hot fever took hold of me. Everything aches. Medical says rest.', 4, 'sick');
      }
      sim.world.addLog(`A viral outbreak. ${victims.map(v => v.name.split(' ')[0]).join(', ')} take to their bunks.`, 'event');
      sim.rememberAll('event', 'A strange virus is going around the colony. Medical is on it.', 2);
    },
    onEnd(sim) {
      sim.world.addLog('The outbreak breaks. The colony recovers its strength.', 'event');
    }
  },

  festival: {
    id: 'festival', name: 'Founding Festival', icon: '🎉', duration: 1, weight: 10, minDay: 4,
    desc: 'Music, synthesized sweets, and full plates by Outpost Command.',
    onStart(sim) {
      sim.world.festival = true;
      sim.world.stockpile.food = Math.max(sim.world.stockpile.food, sim.world.stockpile.food + 8);
      sim.rememberAll('event', 'Founding Festival! Music outside Command, and the replicators are running sweeteners.', 3);
      sim.world.addLog('The colony gathers for the Founding Festival. Mood rises; ties to the Federation deepen.', 'event');
      sim.world.metrics.faith += 6;
    },
    onDay(sim) {
      for (const n of sim.world.npcs) if (n.alive) n.stats.mood += sim.rng.range(2, 6);
    },
    onEnd(sim) {
      sim.world.festival = false;
      sim.world.addLog('The festival ends. The music fades; the colony returns to routine.', 'event');
    }
  },

  migration: {
    id: 'migration', name: 'Colony Shuttle', icon: '🛬', duration: 0, weight: 7, minDay: 6,
    desc: 'A shuttle descends through the clouds carrying new settlers.',
    onStart(sim) {
      const n = sim.rng.int(2, 4);
      const names = sim.spawnMigrants(n);
      sim.world.addLog(`A colony shuttle lands: ${names.join(', ')} join the outpost.`, 'event');
      sim.rememberAll('event', `A shuttle arrived with new settlers — ${names[names.length - 1]} among them.`, 2);
    },
    onEnd() {}
  },

  boom: {
    id: 'boom', name: 'Mineral Surge', icon: '💎', duration: 3, weight: 7, minDay: 5,
    desc: 'The crystal forests thicken; the tide leaves alloy salvage on the sand.',
    onStart(sim) {
      for (const t of sim.world.tiles) {
        if (t.biome === 'grass' || t.biome === 'forest') {
          if (sim.rng.chance(0.35)) t.berry = Math.min(4, t.berry + sim.rng.int(1, 3));
        }
      }
      sim.world.stockpile.wood += 12;
      sim.world.terrainVersion++;
      sim.rememberAll('event', 'The crystal forests are thick with growth, and the tide stranded alloy salvage on the shore.', 2);
      sim.world.addLog('A mineral surge: flora swells and the shore yields salvage.', 'event');
    },
    onEnd(sim) {
      sim.world.addLog('The surge fades. The land settles back to normal.', 'event');
    }
  },

  fire: {
    id: 'fire', name: 'Wildfire', icon: '🔥', duration: 1, weight: 8, minDay: 5,
    desc: 'Smoke on the horizon. Someone dropped a torch in dry grass.',
    onStart(sim) {
      const started = sim.startFire();
      if (started) {
        sim.world.addLog("Fire! Flames race through the dry growth on the colony's edge.", 'warn');
        sim.rememberAll('event', 'There is a wildfire on the planet. The smoke smells like endings.', 3);
      }
    },
    onEnd(sim) {
      sim.world.addLog('The fires are out. Scarred earth will green again in time.', 'event');
    }
  },

  awakening: {
    id: 'awakening', name: 'Subspace Anomaly', icon: '🌌', duration: 3, weight: 6, minDay: 10,
    desc: 'A harmonic hum rides every channel. People speak of messages.',
    onStart(sim) {
      sim.rememberAll('event', 'A harmonic hum rides every subspace channel. People speak of messages in the static.', 4);
      sim.world.addLog('A subspace anomaly washes over the colony. Ties to the Federation deepen.', 'event');
      for (const n of sim.world.npcs) if (n.alive) n.stats.awareness += sim.rng.range(4, 10);
    },
    onDay(sim) {
      sim.world.metrics.faith += sim.rng.range(2, 5);
      for (const n of sim.world.npcs) if (n.alive) n.stats.faith += sim.rng.range(1, 3);
    },
    onEnd(sim) {
      sim.world.addLog('The anomaly settles into a quiet, steady pulse.', 'event');
    }
  },

  conflict: {
    id: 'conflict', name: 'Colony Dispute', icon: '⚡', duration: 1, weight: 9, minDay: 5,
    desc: 'Words turn to shouting in the commons.',
    onStart(sim) {
      const alive = sim.world.npcs.filter(n => n.alive && n.age >= 16);
      if (alive.length < 4) return;
      const a = sim.rng.pick(alive);
      let b = sim.rng.pick(alive);
      let guard = 0;
      while (b === a && guard++ < 20) b = sim.rng.pick(alive);
      if (a === b) return;
      sim.opinionShift(a, b, -sim.rng.int(25, 45));
      sim.opinionShift(b, a, -sim.rng.int(25, 45));
      sim.addMemory(a, 'social', `A bitter quarrel with ${b.name}. Voices raised, pride hurt.`, 4, 'quarrel-' + b.id);
      sim.addMemory(b, 'social', `A bitter quarrel with ${a.name}. Voices raised, pride hurt.`, 4, 'quarrel-' + a.id);
      a.stats.mood -= sim.rng.range(6, 12);
      b.stats.mood -= sim.rng.range(6, 12);
      // neighbors take sides slightly
      for (const n of sim.world.npcs) {
        if (!n.alive || n === a || n === b) continue;
        if (sim.rng.chance(0.4)) sim.opinionShift(n, a, sim.rng.int(-12, 8));
        if (sim.rng.chance(0.4)) sim.opinionShift(n, b, sim.rng.int(-12, 8));
        n.stats.awareness += 1;
      }
      sim.world.addLog(`${a.name} and ${b.name} clash in the commons. The colony splits into quiet camps.`, 'warn');
    },
    onEnd() {}
  }
};

export function pickEvent(rng, world) {
  const pool = Object.values(EVENTS).filter(e =>
    (world.metrics.day >= e.minDay) &&
    !world.activeEvents.some(a => a.id === e.id)
  );
  if (!pool.length) return null;
  const total = pool.reduce((s, e) => s + e.weight, 0);
  let r = rng.next() * total;
  for (const e of pool) { r -= e.weight; if (r <= 0) return e; }
  return pool[pool.length - 1];
}