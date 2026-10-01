import { StyleSheet, Text, View } from 'react-native'
import { colors, spacing } from '../theme'

export default function DateBanner({ label }: { label: string }) {
  return (
    <View style={styles.wrap}>
      <View style={styles.tick} />
      <Text style={styles.label}>{label.toUpperCase()}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 2,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm + 2,
    backgroundColor: colors.brandSoft,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  tick: {
    width: 20,
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.brand,
  },
  label: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.6,
    color: colors.brandStrong,
  },
})
