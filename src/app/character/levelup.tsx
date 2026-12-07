import { Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { choiceSpecs } from '../../character/choices';
import { maxSpellLevel } from '../../character/combat';
import { LevelUpPlan, derive, fmtMod, levelUp } from '../../character/engine';
import { RULES, getClass } from '../../character/rules';
import { useActiveCharacter, useCharacters } from '../../character/store';
import { ABILITIES, ABILITY_SHORT, Ability } from '../../character/types';
import { getIndex } from '../../compendium/store';
import { EntrySheet } from '../../components/compendium/EntrySheet';
import { useQuickRoll } from '../../components/QuickRoll';
import { Button, MultiPicker, Picker, Row, Section, Segmented, close, useStyles } from '../../components/ui';
import { Palette } from '../../theme/colors';

type AsiMode = 'two' | 'split' | 'feat';

/** Guided level up: class, hit points, new features, subclass, ASI/feat and new choices, then one tap to apply. */
export default function LevelUp() {
  const c = useActiveCharacter();
  const update = useCharacters((s) => s.update);
  const quickRoll = useQuickRoll();
  const [st, pal] = useStyles(styles);
  const [className, setClassName] = useState<string>(c?.classes[0]?.name ?? 'Fighter');
  const [hpMode, setHpMode] = useState<'average' | 'roll'>('average');
  const [rolled, setRolled] = useState<number | null>(null);
  const [subclass, setSubclass] = useState<string | null>(null);
  const [asiMode, setAsiMode] = useState<AsiMode>('two');
  const [asi, setAsi] = useState<Ability[]>([]);
  const [feat, setFeat] = useState<string | null>(null);
  const [picking, setPicking] = useState<'class' | 'subclass' | 'feat' | null>(null);
  const [choices, setChoices] = useState<Record<string, string[]>>({});
  const [choosing, setChoosing] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  const k = getClass(className);
  const current = c?.classes.find((x) => x.name === className);
  const newLevel = (current?.level ?? 0) + 1;
  const needsSubclass = !!k && !current?.subclass && k.subclassLevels[0] === newLevel;
  const featureNames = k?.features.filter((f) => f.level === newLevel) ?? [];
  const isAsi = !!k?.asiLevels.includes(newLevel);
  const isBoon = featureNames.some((f) => f.name === 'Epic Boon');
  const featCategory = isBoon ? 'Epic Boon Feat' : 'General Feat';

  const asiBonus: Partial<Record<Ability, number>> = {};
  if (isAsi && asiMode === 'two' && asi[0]) asiBonus[asi[0]] = 2;
  if (isAsi && asiMode === 'split') for (const a of asi.slice(0, 2)) asiBonus[a] = 1;
  const plan: LevelUpPlan = {
    className,
    hp: hpMode === 'roll' && rolled != null ? { mode: 'roll', value: rolled } : { mode: 'average' },
    subclass: needsSubclass ? subclass : undefined,
    asi: asiBonus,
    feat: (isAsi && asiMode === 'feat') || isBoon ? feat : null,
  };

  // Cheap to recompute (a few derives) and the React Compiler memoizes this screen.
  const before = c ? derive(c) : null;
  const draft = c ? { ...levelUp(c, plan), choices: { ...c.choices, ...choices } } : null;
  const after = draft ? derive(draft) : null;
  const specs = draft ? choiceSpecs(draft) : [];
  const featItems = useMemo(
    () => getIndex().filter((e) => e.cat === 'feat' && e.facets.category === featCategory).map((e) => ({ value: e.id, label: e.name, detail: e.subtitle, badge: e.source })),
    [featCategory],
  );

  if (!c || !before || !after || !draft || !k) return null;
  const subFeatures = k.subclasses.find((s) => s.shortName === (subclass ?? current?.subclass))?.features.filter((f) => f.level === newLevel) ?? [];
  const avg = k.hitDie / 2 + 1;
  const scoreAfter = (a: Ability) => after.scores[a].value;
  const pendingChoices = specs.filter((sp) => (draft.choices[sp.key] ?? []).length < sp.count);
  const ready =
    (hpMode === 'average' || rolled != null) &&
    (!needsSubclass || !!subclass) &&
    (!isAsi || (asiMode === 'two' ? asi.length >= 1 : asiMode === 'split' ? asi.length === 2 : !!feat)) &&
    (!isBoon || !!feat) &&
    ABILITIES.every((a) => scoreAfter(a) <= 20 || before.scores[a].value > 20);
  const castBefore = before.spellcasting.find((s) => s.className === className);
  const castAfter = after.spellcasting.find((s) => s.className === className);

  const toggleAsi = (a: Ability) => {
    if (asiMode === 'two') setAsi([a]);
    else setAsi((x) => (x.includes(a) ? x.filter((y) => y !== a) : [...x, a].slice(-2)));
  };

  return (
    <View style={st.root}>
      <Stack.Screen options={{ title: 'Level Up' }} />
      <ScrollView contentContainerStyle={st.content}>
        <Text style={st.big}>Level {before.level} → {after.level}</Text>
        <Text style={st.sub}>{className} {newLevel}{newLevel === 1 ? ' (multiclass)' : ''}</Text>

        <Section title="Class">
          {c.classes.map((x, i) => (
            <Row key={x.name} first={i === 0} label={`${x.name} ${x.level} → ${x.level + 1}`}
              onPress={() => { setClassName(x.name); setSubclass(null); setAsi([]); setFeat(null); setChoices({}); }}
              right={x.name === className ? <Text style={st.check}>✓</Text> : <View />} />
          ))}
          <Row label={c.classes.some((x) => x.name === className) ? 'Multiclass into…' : `${className} 1 (new class)`} valueStyle={{ color: pal.accent }} onPress={() => setPicking('class')} />
        </Section>

        <Section title="Hit Points" footer={`Max HP ${before.maxHp.value} → ${after.maxHp.value}. CON ${fmtMod(before.mods.con)} is added either way.`}>
          <View style={st.pad}>
            <Segmented options={[{ value: 'average', label: `Average (${avg})` }, { value: 'roll', label: `Roll d${k.hitDie}` }]} value={hpMode} onChange={(v) => setHpMode(v)} />
            {hpMode === 'roll' && (
              <Button style={{ marginTop: 10 }} kind="tinted" title={rolled == null ? `Roll d${k.hitDie}` : `Rolled ${rolled} · roll again`}
                onPress={() => quickRoll(`1d${k.hitDie}`, { label: `${className} hit points`, onResult: (r) => setRolled(r.dice[0].value) })} />
            )}
          </View>
        </Section>

        {needsSubclass && (
          <Section title="Subclass">
            <Row first label={k.subclasses.find((s) => s.shortName === subclass)?.name ?? 'Choose a subclass'} valueStyle={{ color: subclass ? pal.label : pal.orange }} value={subclass ? '' : 'Required'} onPress={() => setPicking('subclass')} />
          </Section>
        )}

        {(featureNames.length > 0 || subFeatures.length > 0) && (
          <Section title="New Features" footer="Tap to read.">
            {[...featureNames.map((f) => ({ ...f, src: className })), ...subFeatures.map((f) => ({ ...f, src: k.subclasses.find((s) => s.features.includes(f))?.name ?? '' }))]
              .filter((f) => !/Subclass$/.test(f.name))
              .map((f, i) => (
                <Row key={`${f.src}-${f.name}`} first={i === 0} label={f.name} detail={f.src} onPress={f.id ? () => setPreview(f.id) : undefined} />
              ))}
          </Section>
        )}

        {(isAsi || isBoon) && (
          <Section title={isBoon ? 'Epic Boon' : 'Ability Score Improvement'} footer={isBoon ? undefined : 'Scores can’t go above 20 this way. Or take a General feat instead.'}>
            {!isBoon && (
              <View style={st.pad}>
                <Segmented options={[{ value: 'two', label: '+2 one' }, { value: 'split', label: '+1 two' }, { value: 'feat', label: 'Feat' }]} value={asiMode} onChange={(m) => { setAsiMode(m); setAsi([]); }} />
              </View>
            )}
            {!isBoon && asiMode !== 'feat' ? (
              <View style={[st.pad, st.chips]}>
                {ABILITIES.map((a) => {
                  const on = asi.includes(a);
                  const capped = !on && before.scores[a].value + (asiMode === 'two' ? 2 : 1) > 20;
                  return (
                    <Pressable key={a} disabled={capped} onPress={() => toggleAsi(a)} style={[st.chip, on && st.chipOn, capped && { opacity: 0.35 }]}>
                      <Text style={[st.chipText, on && st.chipTextOn]}>{ABILITY_SHORT[a]} {scoreAfter(a)}</Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : (
              <Row first={isBoon} label={feat ? getIndex().find((e) => e.id === feat)?.name ?? feat : `Choose a ${isBoon ? 'boon' : 'feat'}`} valueStyle={{ color: feat ? pal.label : pal.orange }}
                value={feat ? '' : 'Required'} onPress={() => setPicking('feat')} />
            )}
          </Section>
        )}

        {pendingChoices.length > 0 && (
          <Section title="New Choices" footer="Your class asks for more picks at this level.">
            {specs.map((sp, i) => {
              const have = (draft.choices[sp.key] ?? []).length;
              return (
                <Row key={sp.key} first={i === 0} label={sp.title} detail={sp.source} value={`${have}/${sp.count}`}
                  valueStyle={{ color: have === sp.count ? pal.green : pal.orange, fontWeight: '700' }} onPress={() => setChoosing(sp.key)} />
              );
            })}
          </Section>
        )}

        {castAfter && (
          <Section title="Spellcasting" footer="Pick new spells from the Spells tab after levelling up.">
            <Row first label="Cantrips" value={`${castBefore?.cantrips ?? 0} → ${castAfter.cantrips}`} />
            <Row label="Prepared spells" value={`${castBefore?.prepared ?? 0} → ${castAfter.prepared}`} />
            <Row label="Highest spell level" value={`${maxSpellLevel(className, newLevel - 1, current?.subclass ?? null)} → ${maxSpellLevel(className, newLevel, subclass ?? current?.subclass ?? null)}`} />
          </Section>
        )}

        <View style={{ marginHorizontal: 16 }}>
          <Button title={ready ? `Level Up to ${after.level}` : 'Finish the choices above'} disabled={!ready}
            onPress={() => {
              update(c.id, () => draft);
              close();
            }} />
        </View>
      </ScrollView>

      <Picker
        visible={picking === 'class'}
        title="Multiclass Into"
        items={RULES.classes.filter((x) => !c.classes.some((y) => y.name === x.name)).map((x) => ({ value: x.name, label: x.name, detail: `d${x.hitDie}` }))}
        value={null}
        onPick={(v) => { setClassName(v); setSubclass(null); setAsi([]); setFeat(null); setChoices({}); }}
        onClose={() => setPicking(null)}
      />
      <Picker
        visible={picking === 'subclass'}
        title={`${className} Subclass`}
        items={k.subclasses.map((x) => ({ value: x.shortName, label: x.name, badge: x.source }))}
        value={subclass}
        onPick={setSubclass}
        onClose={() => setPicking(null)}
      />
      <Picker visible={picking === 'feat'} title={isBoon ? 'Epic Boon' : 'General Feat'} items={featItems} value={feat} onPick={setFeat} onClose={() => setPicking(null)} />
      {choosing && (() => {
        const sp = specs.find((x) => x.key === choosing)!;
        return (
          <MultiPicker visible title={sp.title} count={sp.count} options={sp.options} value={draft.choices[sp.key] ?? []}
            onChange={(v) => setChoices((x) => ({ ...x, [sp.key]: v }))} onClose={() => setChoosing(null)} />
        );
      })()}
      <EntrySheet id={preview} onClose={() => setPreview(null)} />
    </View>
  );
}

const styles = (c: Palette) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: c.background },
    content: { paddingTop: 12, paddingBottom: 60 },
    big: { fontSize: 30, fontWeight: '700', color: c.label, textAlign: 'center' },
    sub: { fontSize: 15, color: c.secondaryLabel, textAlign: 'center', marginBottom: 16 },
    check: { fontSize: 17, color: c.accent, fontWeight: '700' },
    pad: { padding: 12 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { paddingHorizontal: 12, height: 34, borderRadius: 17, backgroundColor: c.fill, justifyContent: 'center' },
    chipOn: { backgroundColor: c.accent },
    chipText: { fontSize: 14, fontWeight: '600', color: c.label },
    chipTextOn: { color: c.onAccent },
  });
