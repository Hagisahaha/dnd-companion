import { describe, expect, it } from 'vitest';
import { getEntry } from '../compendium/store';
import { applyDamage, applyHealing, applyTempHp, derive, longRest, newCharacter, shortRest } from './engine';
import { RULES } from './rules';
import type { Character } from './types';

function make(p: Partial<Character>): Character {
  return { ...newCharacter('t'), ...p };
}

describe('derive: core numbers', () => {
  const wiz = make({
    name: 'Vex',
    classes: [{ name: 'Wizard', level: 5, subclass: 'Evoker' }],
    speciesId: 'species:elf|xphb',
    backgroundId: 'background:sage|xphb',
    baseScores: { str: 8, dex: 14, con: 13, int: 15, wis: 12, cha: 10 },
    backgroundBonus: { int: 2, con: 1 },
    otherBonus: { int: 1 }, // ASI at 4
    skills: { arcana: 1, history: 1, investigation: 2 },
  });
  const d = derive(wiz);

  it('scores, modifiers and proficiency bonus', () => {
    expect(d.scores.int.value).toBe(18);
    expect(d.scores.int.parts.map((p) => p.label)).toEqual(['Base', 'Background', 'Other bonuses']);
    expect(d.mods.int).toBe(4);
    expect(d.pb).toBe(3);
  });

  it('class saves come from the starting class', () => {
    expect(d.saves.int).toMatchObject({ value: 7, proficient: true });
    expect(d.saves.wis).toMatchObject({ value: 4, proficient: true });
    expect(d.saves.str).toMatchObject({ value: -1, proficient: false });
  });

  it('skills with proficiency and expertise', () => {
    const s = (k: string) => d.skills.find((x) => x.key === k)!.stat.value;
    expect(s('arcana')).toBe(7);
    expect(s('investigation')).toBe(10);
    expect(s('athletics')).toBe(-1);
    // Sage gives Arcana + History automatically.
    expect(d.skills.find((x) => x.key === 'history')).toMatchObject({ prof: 1, fromBackground: true });
    expect(d.passivePerception.value).toBe(11);
  });

  it('wizard 5 spellcasting matches the PHB table', () => {
    expect(d.spellcasting[0]).toMatchObject({ ability: 'int', cantrips: 4, prepared: 9 });
    expect(d.spellcasting[0].dc.value).toBe(15);
    expect(d.spellcasting[0].attack.value).toBe(7);
    expect(d.slots.map((s) => s.max)).toEqual([4, 3, 2]);
  });

  it('hit points: max die at level 1, average after, CON every level', () => {
    // d6: 6 + 4×4 = 22, CON 14 → +2 × 5 = 10
    expect(d.maxHp.value).toBe(32);
    expect(d.hitDice).toEqual([{ faces: 6, total: 5, used: 0 }]);
  });

  it('lists features up to the current level, including the subclass', () => {
    const names = d.features.map((f) => f.name);
    expect(names).toContain('Arcane Recovery');
    expect(names).toContain('Memorize Spell');
    expect(names).not.toContain('Spell Mastery');
    expect(d.features.some((f) => f.source.includes('Evoker'))).toBe(true);
  });

  it('every listed feature links to a compendium entry', () => {
    for (const cls of RULES.classes) {
      const c = derive(make({ classes: [{ name: cls.name, level: 20, subclass: cls.subclasses.find((s) => s.source === 'XPHB')?.shortName ?? null }] }));
      for (const f of c.features) expect(f.id && getEntry(f.id), `${cls.name}: ${f.name}`).toBeTruthy();
      for (const r of c.resources) expect(r.featureId && getEntry(r.featureId), `${cls.name}: ${r.name}`).toBeTruthy();
    }
  });
});

describe('derive: armor class and speed', () => {
  const base = { baseScores: { str: 15, dex: 14, con: 16, int: 8, wis: 14, cha: 10 } };

  it('barbarian unarmored defense and fast movement', () => {
    const d = derive(make({ ...base, classes: [{ name: 'Barbarian', level: 5, subclass: 'Berserker' }], shield: true }));
    expect(d.ac.value).toBe(10 + 2 + 3 + 2);
    expect(d.speed.value).toBe(40);
    expect(d.resources.find((r) => r.key === 'rage')).toMatchObject({ max: 3, shortRest: 1 });
  });

  it('monk unarmored defense and movement', () => {
    const d = derive(make({ ...base, classes: [{ name: 'Monk', level: 6, subclass: null }] }));
    expect(d.ac.value).toBe(10 + 2 + 2);
    expect(d.speed.value).toBe(30 + 15);
    expect(d.resources.find((r) => r.key === 'focus')?.max).toBe(6);
  });

  it('medium armor caps DEX at +2, heavy ignores it', () => {
    const dex18 = { ...base.baseScores, dex: 18 };
    expect(derive(make({ baseScores: dex18, armorId: 'item:breastplate|xphb' })).ac.value).toBe(16);
    expect(derive(make({ baseScores: dex18, armorId: 'item:plate armor|xphb', shield: true })).ac.value).toBe(20);
  });

  it('heavy armor without the STR requirement slows you down', () => {
    const d = derive(make({ baseScores: { ...base.baseScores, str: 13 }, armorId: 'item:plate armor|xphb' }));
    expect(d.speed.value).toBe(20);
    expect(d.warnings.some((w) => w.includes('STR 15'))).toBe(true);
  });

  it('overrides win and say so', () => {
    const d = derive(make({ ...base, overrides: { ac: 21 } }));
    expect(d.ac).toMatchObject({ value: 21, overridden: true });
  });
});

describe('derive: multiclass spell slots', () => {
  it('paladin 3 / sorcerer 3 uses caster level 5 (half rounds up)', () => {
    const d = derive(make({ classes: [{ name: 'Paladin', level: 3, subclass: null }, { name: 'Sorcerer', level: 3, subclass: null }] }));
    expect(d.slots.map((s) => s.max)).toEqual([4, 3, 2]);
    expect(d.spellcasting.map((s) => s.className)).toEqual(['Paladin', 'Sorcerer']);
    // Saves come only from the first class: Paladin = WIS, CHA.
    expect(d.saves.wis.proficient && d.saves.cha.proficient && !d.saves.con.proficient).toBe(true);
  });

  it('single-class paladin uses its own table', () => {
    expect(derive(make({ classes: [{ name: 'Paladin', level: 1, subclass: null }] })).slots.map((s) => s.max)).toEqual([2]);
  });

  it('warlock pact magic is separate from slots', () => {
    const d = derive(make({ classes: [{ name: 'Warlock', level: 5, subclass: null }] }));
    expect(d.slots).toEqual([]);
    expect(d.pact).toMatchObject({ max: 2, level: 3 });
  });

  it('eldritch knight 7 is a third caster with 4/2 slots', () => {
    const d = derive(make({ classes: [{ name: 'Fighter', level: 7, subclass: 'Eldritch Knight' }] }));
    expect(d.slots.map((s) => s.max)).toEqual([4, 2]);
    expect(d.spellcasting[0].ability).toBe('int');
  });
});

describe('hit points and rests', () => {
  const fighter = () => make({ classes: [{ name: 'Fighter', level: 3, subclass: null }], baseScores: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 8 }, hp: { current: 28, temp: 0 } });

  it('temp HP absorb damage first and do not stack', () => {
    let c = applyTempHp(fighter(), 5);
    c = applyTempHp(c, 3);
    expect(c.hp.temp).toBe(5);
    c = applyDamage(c, 8).character;
    expect(c.hp).toEqual({ current: 25, temp: 0 });
  });

  it('concentration save DC is half the damage, min 10, max 30', () => {
    const c = { ...fighter(), concentration: 'Bless' };
    expect(applyDamage(c, 7).concentrationDc).toBe(10);
    expect(applyDamage(c, 27).concentrationDc).toBe(13);
    expect(applyDamage(fighter(), 27).concentrationDc).toBeNull();
  });

  it('damage at 0 HP fails a death save; massive damage kills', () => {
    const down = applyDamage(fighter(), 28).character;
    expect(down.hp.current).toBe(0);
    expect(applyDamage(down, 3).character.deathSaves.fail).toBe(1);
    expect(applyDamage(fighter(), 28 + 28).instantDeath).toBe(true);
    expect(applyHealing(applyDamage(down, 3).character, 4)).toMatchObject({ hp: { current: 4 }, deathSaves: { success: 0, fail: 0 } });
  });

  it('short rest restores per-feature, long rest restores everything', () => {
    let c: Character = { ...fighter(), resourcesUsed: { secondwind: 2, actionsurge: 1 }, slotsUsed: [1], exhaustion: 2, hp: { current: 5, temp: 2 } };
    c = shortRest(c);
    expect(c.resourcesUsed).toEqual({ secondwind: 1, actionsurge: 0 });
    c = longRest(c);
    expect(c.resourcesUsed).toEqual({});
    expect(c.hp).toEqual({ current: 28, temp: 0 });
    expect(c.exhaustion).toBe(1);
  });
});

describe('short rest hit dice and level up', () => {
  it('each hit die heals roll + CON, minimum 1, and is marked spent', async () => {
    const { spendHitDice } = await import('./engine');
    const c = make({ classes: [{ name: 'Fighter', level: 4, subclass: null }], baseScores: { str: 10, dex: 10, con: 6, int: 10, wis: 10, cha: 10 }, hp: { current: 5, temp: 0 } });
    // CON 6 → −2: a 1 still heals 1, a 7 heals 5.
    const out = spendHitDice(c, [{ faces: 10, value: 1 }, { faces: 10, value: 7 }]);
    expect(out.healed).toBe(6);
    expect(out.character.hitDiceUsed[10]).toBe(2);
    expect(derive(out.character).hitDice[0]).toMatchObject({ total: 4, used: 2 });
  });

  it('average HP: max and current rise together', async () => {
    const { levelUp } = await import('./engine');
    const c = make({ classes: [{ name: 'Wizard', level: 2, subclass: null }], baseScores: { str: 8, dex: 14, con: 14, int: 16, wis: 12, cha: 10 } });
    const c0 = { ...c, hp: { current: derive(c).maxHp.value - 3, temp: 0 } };
    const up = levelUp(c0, { className: 'Wizard', hp: { mode: 'average' }, subclass: 'Evoker' });
    expect(up.classes[0]).toEqual({ name: 'Wizard', level: 3, subclass: 'Evoker' });
    expect(derive(up).maxHp.value - derive(c0).maxHp.value).toBe(4 + 2);
    expect(up.hp.current).toBe(c0.hp.current + 6);
  });

  it('rolled HP is remembered, ASI and feats apply, multiclassing adds a class', async () => {
    const { levelUp } = await import('./engine');
    const c = make({ classes: [{ name: 'Fighter', level: 3, subclass: 'Champion' }], baseScores: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 8 } });
    const up = levelUp(c, { className: 'Fighter', hp: { mode: 'roll', value: 2 }, asi: { str: 2 } });
    expect(derive(up).maxHp.value - derive(c).maxHp.value).toBe(2 + 2);
    expect(derive(up).scores.str.value).toBe(18);
    const multi = levelUp(up, { className: 'Rogue', hp: { mode: 'average' }, feat: 'feat:alert|xphb' });
    expect(multi.classes.map((x) => `${x.name} ${x.level}`)).toEqual(['Fighter 4', 'Rogue 1']);
    expect(derive(multi).maxHp.value - derive(up).maxHp.value).toBe(5 + 2);
    expect(multi.feats).toContain('feat:alert|xphb');
  });
});

describe('migrate', () => {
  it('fills every field a fresh character has, for saves from older builds', async () => {
    const { migrate } = await import('./engine');
    const fresh = newCharacter('x');
    const old = { id: 'x', name: 'Old', classes: [{ name: 'Wizard', level: 3, subclass: null }], baseScores: fresh.baseScores } as unknown as Character;
    const m = migrate(old);
    for (const key of Object.keys(fresh)) expect(m[key as keyof Character], key).not.toBeUndefined();
    expect(m.name).toBe('Old');
    expect(() => derive(m)).not.toThrow();
  });
});

describe('species spells', () => {
  it('Drow: lineage spells by level, free casts per long rest, DC from the chosen ability', async () => {
    const { spells, castOptions, castSpell } = await import('./combat');
    const drow = make({
      classes: [{ name: 'Fighter', level: 5, subclass: null }],
      speciesId: 'species:elf|xphb',
      baseScores: { str: 15, dex: 14, con: 13, int: 10, wis: 12, cha: 16 },
      choices: { 'species:lineage': ['Drow'], 'species:spell-ability': ['cha'] },
    });
    const d = derive(drow);
    expect(d.resources.filter((r) => r.key.startsWith('innate:')).map((r) => [r.name, r.max])).toEqual([
      ['Faerie Fire (Elf)', 1],
      ['Darkness (Elf)', 1],
    ]);
    const list = spells(drow, d).filter((s) => s.className === 'Species');
    expect(list.map((s) => s.name)).toEqual(['Dancing Lights', 'Faerie Fire', 'Darkness']);
    const ff = list.find((s) => s.name === 'Faerie Fire')!;
    expect(ff.save?.dc).toBe(8 + 3 + 3);
    const opt = castOptions(ff, d)[0];
    expect(opt.how).toEqual({ innate: 'innate:spell:faerie fire|xphb' });
    const after = castSpell(drow, ff, opt.how);
    expect(castOptions(spells(after).find((s) => s.name === 'Faerie Fire')!, derive(after))).toEqual([]);
    expect(longRest(after).resourcesUsed).toEqual({});
  });

  it('level gates and no spells before the lineage is chosen', async () => {
    const { spells } = await import('./combat');
    const elf = make({ classes: [{ name: 'Wizard', level: 2, subclass: null }], speciesId: 'species:elf|xphb', choices: { 'species:lineage': ['Wood Elf'] } });
    expect(spells(elf).filter((s) => s.className === 'Species').map((s) => s.name)).toEqual(['Druidcraft']);
    expect(spells({ ...elf, choices: {} }).filter((s) => s.className === 'Species')).toEqual([]);
  });

  it('Aasimar Light uses CHA; High Elf picks a Wizard cantrip; Astral Elf picks a set', async () => {
    const { spells } = await import('./combat');
    const { choiceSpecs } = await import('./choices');
    const aas = make({ classes: [{ name: 'Cleric', level: 1, subclass: null }], speciesId: 'species:aasimar|xphb', baseScores: { str: 10, dex: 10, con: 10, int: 10, wis: 16, cha: 14 } });
    expect(choiceSpecs(aas).some((s) => s.key === 'species:spell-ability')).toBe(false);
    expect(spells(aas).find((s) => s.name === 'Light' && s.className === 'Species')).toBeTruthy();

    const high = make({ speciesId: 'species:elf|xphb', choices: { 'species:lineage': ['High Elf'], 'species:cantrip': ['spell:fire bolt|xphb'] } });
    const cantrip = choiceSpecs(high).find((s) => s.key === 'species:cantrip')!;
    expect(cantrip.options.some((o) => o.value === 'spell:fire bolt|xphb')).toBe(true);
    expect(cantrip.options.some((o) => o.value === 'spell:cure wounds|xphb')).toBe(false);
    expect(spells(high).filter((s) => s.className === 'Species').map((s) => s.name)).toEqual(['Fire Bolt']);

    const astral = make({ speciesId: 'species:astral elf|aag', choices: { 'species:spell-set': ['2'] } });
    expect(choiceSpecs(astral).find((s) => s.key === 'species:spell-set')?.options.map((o) => o.label)).toEqual(['Dancing Lights', 'Light', 'Sacred Flame']);
    expect(spells(astral).filter((s) => s.className === 'Species').map((s) => s.name)).toEqual(['Sacred Flame']);
  });
});
