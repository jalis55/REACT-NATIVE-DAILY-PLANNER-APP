import { StyleSheet, Text, View } from 'react-native'
import Svg, { Circle } from 'react-native-svg'
import { colors, radius, spacing } from '../theme'

function headline(completed: number, total: number): string {
  if (total === 0) return 'Fresh start.'
  if (completed === 0) return "Let's get going."
  if (completed >= total) return 'All done!'
  if ((completed / total) * 100 >= 70) return 'Almost there.'
  return 'Keep it going.'
}

const RING = 76
const STROKE = 7

export default function MomentumCard({
  completed,
  total,
}: {
  completed: number
  total: number
}) {
  const percent = total ? Math.round((completed / total) * 100) : 0
  const r = (RING - STROKE) / 2
  const circumference = 2 * Math.PI * r
  const dash = (percent / 100) * circumference

  return (
    <View style={styles.card}>
      <View style={styles.left}>
        <Text style={styles.eyebrow}>TODAY&apos;S MOMENTUM</Text>
        <Text style={styles.headline}>{headline(completed, total)}</Text>
        <Text style={styles.sub}>
          {completed} of {total} task{total === 1 ? '' : 's'} completed
        </Text>

        <View style={styles.track}>
          <View style={[styles.fill, { width: `${percent}%` }]} />
        </View>
      </View>

      <View style={styles.ringWrap}>
        <Svg width={RING} height={RING}>
          <Circle
            cx={RING / 2}
            cy={RING / 2}
            r={r}
            stroke={`${colors.brand}22`}
            strokeWidth={STROKE}
            fill="none"
          />
          <Circle
            cx={RING / 2}
            cy={RING / 2}
            r={r}
            stroke={colors.brand}
            strokeWidth={STROKE}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={`${dash} ${circumference}`}
            transform={`rotate(-90 ${RING / 2} ${RING / 2})`}
          />
        </Svg>
        <Text style={styles.percent}>{percent}%</Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.brandSoft,
    borderWidth: 1,
    borderColor: '#D7EBDE',
  },
  left: { flex: 1, minWidth: 0 },
  eyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.6,
    color: colors.brandStrong,
  },
  headline: {
    marginTop: spacing.xs,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.4,
    color: colors.ink,
  },
  sub: { marginTop: 2, fontSize: 12, color: colors.inkSoft },
  track: {
    marginTop: spacing.sm,
    height: 6,
    maxWidth: 200,
    borderRadius: 3,
    backgroundColor: `${colors.brand}26`,
    overflow: 'hidden',
  },
  fill: { height: '100%', borderRadius: 4, backgroundColor: colors.brand },
  ringWrap: { alignItems: 'center', justifyContent: 'center' },
  percent: {
    position: 'absolute',
    fontSize: 18,
    fontWeight: '800',
    color: colors.ink,
  },
})
