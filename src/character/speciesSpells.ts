/**
 * Spells a species grants (Drow's Dancing Lights, Tiefling legacies, High Elf cantrip…).
 * Which set applies comes from the lineage choice, or from 'species:spell-set' when a
 * species offers unnamed alternatives (Astral Elf). Pure: rules data + the character only.
 */
import { getSpecies, type SpeciesRules } from './rules';
import type { Ability, Character } from './types';

export const SPECIES_CLASS = 'Species';

export type SpeciesSpellSet = SpeciesRules['spells'][number];

/** Sets that actually grant something. */
export function spellSets(c: Character): SpeciesSpellSet[] {
  return getSpecies(c.speciesId)?.spells.filter((v) => v.grants.length || v.choose) ?? [];
}

/** The set in effect, or null when the player still has to choose. */
export function activeSpellSet(c: Character): SpeciesSpellSet | null {
  const sets = spellSets(c);
  if (sets.length <= 1) return sets[0] ?? null;
  const lineage = c.choices?.['species:lineage']?.[0];
  const byName = lineage ? sets.find((s) => s.variant === lineage) : undefined;
  if (byName) return byName;
  if (sets.some((s) => s.variant)) return null; // named lineages: wait for the lineage pick
  const i = Number(c.choices?.['species:spell-set']?.[0]);
  return Number.isInteger(i) ? sets[i] ?? null : null;
}

/** Granted spells at a total character level; `uses` null = at will / cantrip. */
export function speciesGrants(c: Character, level: number): SpeciesSpellSet['grants'] {
  const set = activeSpellSet(c);
  if (!set) return [];
  const seen = new Set<string>();
  return set.grants.filter((g) => g.level <= level && !seen.has(g.id) && seen.add(g.id));
}

/** Spellcasting ability for species spells: the pick, else the class ability if allowed, else the best option. */
export function speciesSpellAbility(c: Character, mods: Record<Ability, number>, classAbility: Ability | null): Ability {
  const set = activeSpellSet(c);
  const options = (set?.ability.length ? set.ability : ['int', 'wis', 'cha']) as Ability[];
  const picked = c.choices?.['species:spell-ability']?.[0] as Ability | undefined;
  if (picked && options.includes(picked)) return picked;
  if (options.length === 1) return options[0];
  if (classAbility && options.includes(classAbility)) return classAbility;
  return [...options].sort((a, b) => mods[b] - mods[a])[0];
}

export const innateKey = (spellId: string) => `innate:${spellId}`;

const SMALL = new Set(['of', 'the', 'without', 'and', 'with', 'from', 'to', 'on', 'in']);
/** "spell:pass without trace|xphb" -> "Pass without Trace" (no compendium load needed). */
export function spellNameFromId(id: string): string {
  const raw = id.replace(/^spell:/, '').split('|')[0];
  return raw
    .split(' ')
    .map((w, i) => (i > 0 && SMALL.has(w) ? w : w.replace(/(^|\/|-)([a-z])/g, (_, p, ch) => p + ch.toUpperCase())))
    .join(' ');
}
