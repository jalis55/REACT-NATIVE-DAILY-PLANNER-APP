import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Header from '../components/Header'
import { colors, radius, spacing } from '../theme'

export default function SettingsScreen() {
  const [reminders, setReminders] = useState(true)

  return (
    <View style={styles.screen}>
      <Header />

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.section}>
          <Text style={styles.eyebrow}>SETTINGS</Text>
          <Text style={styles.h2}>Your account</Text>
        </View>

        <View style={styles.card}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>DP</Text>
          </View>
          <View style={styles.cardBody}>
            <Text style={styles.email}>you@example.com</Text>
            <Text style={styles.muted}>Signed in</Text>
          </View>
        </View>

        <View style={styles.list}>
          <View style={[styles.row, styles.rowBorder]}>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>Reminders</Text>
              <Text style={styles.muted}>A daily nudge for your tasks</Text>
            </View>
            <Switch
              value={reminders}
              onValueChange={setReminders}
              trackColor={{ true: colors.brand, false: colors.line }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View style={[styles.row, styles.rowBorder]}>
            <Text style={styles.rowTitle}>Time zone</Text>
            <Text style={styles.muted}>Device local</Text>
          </View>
        </View>

        <Pressable style={styles.logout} accessibilityRole="button">
          <Ionicons name="log-out-outline" size={18} color={colors.danger} />
          <Text style={styles.logoutText}>Log out</Text>
        </Pressable>
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.app },
  content: { padding: spacing.lg, paddingBottom: 60, gap: spacing.lg },
  section: { gap: 6 },
  eyebrow: { fontSize: 11, fontWeight: '700', letterSpacing: 1.6, color: colors.inkSoft },
  h2: { fontSize: 24, fontWeight: '800', letterSpacing: -0.4, color: colors.ink },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: radius.md,
    backgroundColor: colors.brandSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 16, fontWeight: '800', color: colors.brandStrong },
  cardBody: { flex: 1, minWidth: 0 },
  email: { fontSize: 14, fontWeight: '700', color: colors.ink },
  muted: { fontSize: 12, color: colors.inkSoft },
  list: {
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md + 2,
  },
  rowBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  rowText: { flex: 1, minWidth: 0 },
  rowTitle: { fontSize: 14, fontWeight: '600', color: colors.ink },
  logout: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    height: 52,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  logoutText: { fontSize: 14, fontWeight: '700', color: colors.danger },
})
