import { Stack, useLocalSearchParams } from 'expo-router';
import { useDeferredValue, useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { alwaysPreparedSpells, maxSpellLevel, spellListFor } from '../../character/combat';
import { derive } from '../../character/engine';
import { getSpecies } from '../../character/rules';
import { speciesGrants } from '../../character/speciesSpells';
import { useActiveCharacter, useCharacters } from '../../character/store';
import { getEntry, getIndex, normalize } from '../../compendium/store';
import { openEntry } from '../../components/compendium/Entries';
import { useStyles, close } from '../../components/ui';
import { Palette } from '../../theme/colors';

interface Row {
  id: string;
  name: string;
  level: number;
  school: string;
  key: string;
  classes: string[];
}

/**
 * Add/remove spells for one class, up to the highest level it can cast. Defaults to that class's
 * list; switch the filter off to learn from any list (scrolls, Magical Secrets, feats).
 * Spells the species or class already grants are shown with their source and can't be toggled.
 */
export default function ManageSpells() {
  const { cls } = useLocalSearchParams<{ cls: string }>();
  const c = useActiveCharacter();
  const update = useCharacters((s) => s.update);
  const [st, pal] = useStyles(styles);
  const [q, setQ] = useState('');
  const query = useDeferredValue(q);
  const [lvl, setLvl] = useState<number | null>(null);
  const [classOnly, setClassOnly] = useState(true);

  const cl = c?.classes.find((x) => x.name === cls);
  const d = useMemo(() => (c ? derive(c) : null), [c]);
  const list = cl ? spellListFor(cl.name, cl.subclass) : null;
  const max = cl ? maxSpellLevel(cl.name, cl.level, cl.subclass) : 0;

  const all = useMemo<Row[]>(() => {
    if (!list) return [];
    return getIndex()
      .filter((e) => e.cat === 'spell')
      .map((e) => {
        const data = getEntry(e.id)!.data as { level: number; school: string; classes: string[] };
        return { id: e.id, name: e.name, level: data.level, school: data.school, classes: data.classes, key: e.key };
      })
      .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
  }, [list]);

  /** Spell id -> where it comes from, for spells the character has without picking them here. */
  const granted = useMemo(() => {
    const m = new Map<string, string>();
    if (!c || !d) return m;
    const species = getSpecies(c.speciesId)?.name ?? 'Species';
    for (const g of speciesGrants(c, d.level)) m.set(g.id, species);
    for (const id of c.choices?.['species:cantrip'] ?? []) m.set(id, species);
    for (const g of alwaysPreparedSpells(c)) if (g.className === cls && !m.has(g.id)) m.set(g.id, 'Always prepared');
    return m;
  }, [c, d, cls]);

  const shown = useMemo(() => {
    const n = normalize(query);
    return all.filter((r) =>
      (granted.has(r.id) || ((!classOnly || r.classes.includes(list!)) && r.level <= max)) &&
      (lvl === null || r.level === lvl) && (!n || r.key.includes(n)));
  }, [all, query, lvl, classOnly, granted, list, max]);

  if (!c || !cl || !d || !list) return null;
  const sc = d.spellcasting.find((x) => x.className === cls);
  const mine = c.spells.filter((x) => x.className === cls);
  const cantrips = mine.filter((x) => (getEntry(x.id)?.data as { level: number } | undefined)?.level === 0).length;
  const prepared = mine.filter((x) => x.prepared && (getEntry(x.id)?.data as { level: number } | undefined)?.level !== 0).length;
  const isWizard = cls === 'Wizard';

  const toggle = (r: Row) => {
    if (granted.has(r.id) && !mine.some((x) => x.id === r.id)) return openEntry(r.id);
    const has = mine.some((x) => x.id === r.id);
    update(c.id, (x) => ({
      ...x,
      spells: has
        ? x.spells.filter((y) => !(y.id === r.id && y.className === cls))
        // Wizards copy into the spellbook; it's prepared only while there's room.
        : [...x.spells, { id: r.id, className: cls!, prepared: r.level === 0 || !isWizard || prepared < (sc?.prepared ?? 0) }],
    }));
  };

  return (
    <View style={st.root}>
      <Stack.Screen options={{ title: `${cls} Spells`, headerRight: () => <Pressable onPress={() => close()} hitSlop={8}><Text style={st.done}>Done</Text></Pressable> }} />
      <View style={st.summary}>
        <Text style={st.sumText}>
          Cantrips <Text style={cantrips > (sc?.cantrips ?? 0) ? st.over : st.ok}>{cantrips}/{sc?.cantrips ?? 0}</Text>
          {'   '}Prepared <Text style={prepared > (sc?.prepared ?? 0) ? st.over : st.ok}>{prepared}/{sc?.prepared ?? 0}</Text>
          {isWizard ? `   Spellbook ${mine.length - cantrips}` : ''}
        </Text>
        <Text style={st.sumSub}>{classOnly ? `${list} spell list` : 'All spell lists'} · up to level {max}</Text>
      </View>
      <Pressable onPress={() => setClassOnly((v) => !v)} style={st.filter} accessibilityRole="switch" accessibilityState={{ checked: classOnly }}>
        <Text style={st.filterText}>Only {list} spells</Text>
        <Switch value={classOnly} onValueChange={setClassOnly} trackColor={{ true: pal.accent }} />
      </Pressable>
      <View style={st.field}>
        <TextInput value={q} onChangeText={setQ} placeholder="Search spells" placeholderTextColor={pal.secondaryLabel} style={st.input} autoCorrect={false} />
      </View>
      <View style={{ height: 40 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.chips}>
        {[null, ...Array.from({ length: max + 1 }, (_, i) => i)].map((l) => (
          <Pressable key={String(l)} onPress={() => setLvl(l)} style={[st.chip, lvl === l && st.chipOn]}>
            <Text style={[st.chipText, lvl === l && st.chipTextOn]}>{l === null ? 'All' : l === 0 ? 'Cantrips' : `Level ${l}`}</Text>
          </Pressable>
        ))}
      </ScrollView>
      </View>
      <FlatList
        data={shown}
        keyExtractor={(r) => r.id}
        keyboardShouldPersistTaps="handled"
        getItemLayout={(_, i) => ({ length: 58, offset: 58 * i, index: i })}
        renderItem={({ item }) => {
          const has = mine.find((x) => x.id === item.id);
          const from = has ? undefined : granted.get(item.id);
          const offList = !item.classes.includes(list);
          return (
            <Pressable onPress={() => toggle(item)} onLongPress={() => openEntry(item.id)} style={({ pressed }) => [st.row, pressed && st.pressed]}>
              <View style={{ flex: 1 }}>
                <Text style={st.name}>{item.name}</Text>
                <Text style={st.sub} numberOfLines={1}>{item.level === 0 ? `${item.school} cantrip` : `Level ${item.level} ${item.school}`}{has && !has.prepared && item.level > 0 ? ' · in spellbook' : ''}
                  {from ? <Text style={st.from}>{` · ${from}`}</Text> : offList ? ` · ${item.classes.join(', ') || 'no class list'}` : ''}
                </Text>
              </View>
              <View style={[st.check, (has || from) && st.checkOn, from && st.checkGranted]}>{has || from ? <Text style={st.checkMark}>✓</Text> : null}</View>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = (c: Palette) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: c.background },
    done: { fontSize: 17, color: c.accent, fontWeight: '600', paddingHorizontal: 8 },
    summary: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 6 },
    sumText: { fontSize: 15, color: c.label, fontWeight: '500' },
    sumSub: { fontSize: 13, color: c.secondaryLabel, marginTop: 2 },
    ok: { color: c.accent, fontWeight: '700' },
    over: { color: c.red, fontWeight: '700' },
    field: { marginHorizontal: 16, marginVertical: 6, backgroundColor: c.fill, borderRadius: 10, height: 36, justifyContent: 'center', paddingHorizontal: 10 },
    input: { fontSize: 17, color: c.label, paddingVertical: 0, outlineStyle: 'none' } as object,
    chips: { paddingHorizontal: 16, gap: 8, alignItems: 'center' },
    chip: { paddingHorizontal: 12, height: 30, borderRadius: 15, backgroundColor: c.fill, justifyContent: 'center' },
    chipOn: { backgroundColor: c.accent },
    chipText: { fontSize: 14, color: c.label, fontWeight: '500' },
    chipTextOn: { color: c.onAccent },
    row: { height: 58, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.separator },
    pressed: { backgroundColor: c.fill },
    name: { fontSize: 17, color: c.label },
    sub: { fontSize: 13, color: c.secondaryLabel, marginTop: 2 },
    from: { color: c.accent, fontWeight: '600' },
    filter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: 16, marginTop: 4 },
    filterText: { fontSize: 15, color: c.label },
    checkGranted: { opacity: 0.45 },
    check: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: c.fillStrong, alignItems: 'center', justifyContent: 'center' },
    checkOn: { backgroundColor: c.accent, borderColor: c.accent },
    checkMark: { color: c.onAccent, fontSize: 14, fontWeight: '800' },
  });
