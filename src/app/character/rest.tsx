import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { derive, fmtMod, longRest, shortRest, spendHitDice } from '../../character/engine';
import { useActiveCharacter, useCharacters } from '../../character/store';
import { useQuickRoll } from '../../components/QuickRoll';
import { Button, Row, Section, Stepper, close, useStyles } from '../../components/ui';
import { Palette } from '../../theme/colors';

/** Short rest (spend Hit Dice, then recover short-rest features) and long rest, with what each restores. */
export default function Rest() {
  const { kind } = useLocalSearchParams<{ kind?: string }>();
  const long = kind === 'long';
  const c = useActiveCharacter();
  const update = useCharacters((s) => s.update);
  const quickRoll = useQuickRoll();
  const [st] = useStyles(styles);
  const d = useMemo(() => (c ? derive(c) : null), [c]);
  const [spend, setSpend] = useState<Record<number, number>>({});
  const [healed, setHealed] = useState<number[]>([]);
  if (!c || !d) return null;

  const down = c.hp.current <= 0;
  const restores = d.resources.filter((r) => (long ? r.used > 0 : r.shortRest !== 'none' && r.used > 0));

  const rollHitDice = (faces: number, n: number) => {
    quickRoll(`${n}d${faces}`, {
      label: `Hit Dice (CON ${fmtMod(d.mods.con)} each, min 1)`,
      onResult: (r) => {
        const out = spendHitDice(c, r.dice.map((x) => ({ faces, value: x.value })));
        update(c.id, () => out.character);
        setHealed((h) => [...h, out.healed]);
        setSpend((s) => ({ ...s, [faces]: 0 }));
      },
    });
  };

  return (
    <ScrollView style={st.root} contentContainerStyle={st.content}>
      <Stack.Screen options={{ title: long ? 'Long Rest' : 'Short Rest' }} />
      <View style={st.hp}>
        <Text style={st.hpValue}>{c.hp.current}<Text style={st.hpMax}> / {d.maxHp.value} HP</Text></Text>
        {healed.length > 0 && <Text style={st.healed}>Healed {healed.map((h) => `+${h}`).join(', ')}</Text>}
      </View>

      {down && <Text style={st.warn}>You need at least 1 Hit Point to start a rest.</Text>}

      {!long && (
        <Section title="Spend Hit Dice" footer={`Each die heals its roll ${fmtMod(d.mods.con)} (CON), at least 1. Spent dice come back on a long rest.`}>
          {d.hitDice.map((h, i) => {
            const left = h.total - h.used;
            const n = Math.min(spend[h.faces] ?? 0, left);
            return (
              <View key={h.faces} style={[st.hdRow, i > 0 && st.divider]}>
                <View style={{ flex: 1 }}>
                  <Text style={st.hdName}>d{h.faces}</Text>
                  <Text style={st.hdSub}>{left} of {h.total} left</Text>
                </View>
                <Stepper value={n} min={0} max={left} onChange={(v) => setSpend((s) => ({ ...s, [h.faces]: v }))} />
                <Button title="Roll" kind="tinted" style={st.rollBtn} disabled={!n || down || c.hp.current >= d.maxHp.value} onPress={() => rollHitDice(h.faces, n)} />
              </View>
            );
          })}
        </Section>
      )}

      <Section title={long ? 'A long rest restores' : 'When you finish'}>
        {long ? (
          <>
            <Row first label="Hit Points" value={`to ${d.maxHp.value}`} />
            <Row label="Hit Dice" value="all" />
            {d.slots.some((x) => x.used) && <Row label="Spell slots" value="all" />}
            {c.exhaustion > 0 && <Row label="Exhaustion" value={`${c.exhaustion} → ${c.exhaustion - 1}`} />}
          </>
        ) : null}
        {d.pact && d.pact.used > 0 && <Row first={!long} label="Pact slots" value="all" />}
        {restores.map((r, i) => (
          <Row key={r.key} first={!long && !(d.pact && d.pact.used > 0) && i === 0} label={r.name}
            value={long || r.shortRest === 'all' ? 'all' : `+${r.shortRest}`} />
        ))}
        {!long && !restores.length && !(d.pact && d.pact.used > 0) && <Row first label="Nothing else to recover" />}
      </Section>

      <View style={{ marginHorizontal: 16 }}>
        <Button
          title={long ? 'Finish Long Rest' : 'Finish Short Rest'}
          disabled={down}
          onPress={() => {
            update(c.id, (x) => (long ? longRest(x) : shortRest(x)));
            close();
          }}
        />
      </View>
    </ScrollView>
  );
}

const styles = (c: Palette) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: c.background },
    content: { paddingTop: 12, paddingBottom: 60 },
    hp: { alignItems: 'center', marginBottom: 18 },
    hpValue: { fontSize: 44, fontWeight: '700', color: c.label, fontVariant: ['tabular-nums'] },
    hpMax: { fontSize: 20, fontWeight: '500', color: c.secondaryLabel },
    healed: { fontSize: 15, color: c.green, fontWeight: '600', marginTop: 4 },
    warn: { color: c.red, textAlign: 'center', marginBottom: 12, fontSize: 14 },
    hdRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10 },
    divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator },
    hdName: { fontSize: 17, fontWeight: '600', color: c.label },
    hdSub: { fontSize: 13, color: c.secondaryLabel },
    rollBtn: { height: 36, paddingHorizontal: 14 },
  });
