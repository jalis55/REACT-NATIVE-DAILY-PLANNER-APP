import { StyleSheet, Text, View } from 'react-native'
import { colors, radius, spacing } from '../../theme'

export default function WelcomeScreen() {
  return (
    <View style={styles.wrap}>
      <Text style={styles.logo}>TaskCollab.</Text>
      <Text style={styles.tagline}>Your focused tasks, anywhere.</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    backgroundColor: colors.app,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xl,
    padding: spacing.xl,
  },
  logo: { fontSize: 44, fontWeight: 800, color: colors.ink, letterSpacing: -1 },
  tagline: { fontSize: 16, color: colors.inkSoft, textAlign: 'center', maxWidth: 260 },
})
