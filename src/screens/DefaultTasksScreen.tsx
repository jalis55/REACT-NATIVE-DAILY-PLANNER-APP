import { useCallback, useState } from 'react'
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect } from '@react-navigation/native'
import Header from '../components/Header'
import DateBanner from '../components/DateBanner'
import FAB from '../components/FAB'
import AddTaskSheet from '../components/AddTaskSheet'
import * as repository from '../db/repository'
import type { DefaultTaskTemplate } from '../db/types'
import { badgePalette, colors, radius, spacing } from '../theme'
import { useTaskRefreshStore } from '../store/taskRefreshStore'
import { formatDateLabel, splitTimeLabel, todayKey } from '../utils/date'

export default function DefaultTasksScreen() {
  const [templates, setTemplates] = useState<DefaultTaskTemplate[]>([])
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editing, setEditing] = useState<DefaultTaskTemplate | null>(null)

  const loadTemplates = useCallback(() => {
    setTemplates(repository.getDefaultTaskTemplates())
  }, [])

  useFocusEffect(
    useCallback(() => {
      loadTemplates()
    }, [loadTemplates]),
  )

  const openAdd = () => {
    setEditing(null)
    setSheetOpen(true)
  }

  const openEdit = (template: DefaultTaskTemplate) => {
    setEditing(template)
    setSheetOpen(true)
  }

  const closeSheet = () => {
    setSheetOpen(false)
    setEditing(null)
  }

  const submit = (title: string, time: string) => {
    if (editing) {
      repository.updateDefaultTaskTemplate(editing.id, title, time)
      setTemplates((prev) =>
        prev.map((t) => (t.id === editing.id ? { ...t, title, task_time: time } : t)),
      )
    } else {
      const created = repository.addDefaultTaskTemplate(title, time || '')
      setTemplates((prev) => [...prev, created])
    }
    useTaskRefreshStore.getState().refresh()
    closeSheet()
  }

  const deleteTemplate = (id: string, title: string) => {
    Alert.alert('Remove default?', `Remove "${title}" as a daily default task?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          repository.deleteDefaultTaskTemplate(id)
          setTemplates((prev) => prev.filter((t) => t.id !== id))
          useTaskRefreshStore.getState().refresh()
        },
      },
    ])
  }

  const onRefresh = useCallback(async () => {
    loadTemplates()
  }, [loadTemplates])

  return (
    <View style={styles.screen}>
      <Header />

      <DateBanner label={formatDateLabel(todayKey())} />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={false} onRefresh={onRefresh} />}
      >
        <View style={styles.section}>
          <Text style={styles.h2}>Daily defaults</Text>
        </View>

        {templates.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>
              No default tasks yet. Add one with the + button to pre-fill new days.
            </Text>
          </View>
        ) : (
          <View style={styles.list}>
            {templates.map((template, index) => {
              const tone = badgePalette[index % badgePalette.length]
              const label = splitTimeLabel(template.task_time)

              return (
                <View key={template.id} style={styles.templateCard}>
                  {label ? (
                    <View style={[styles.badge, { backgroundColor: tone.bg }]}>
                      <Text style={[styles.badgeTime, { color: tone.fg }]}>{label.time}</Text>
                      <Text style={[styles.badgePeriod, { color: tone.fg }]}>{label.period}</Text>
                    </View>
                  ) : (
                    <View style={[styles.badge, styles.badgeEmpty]}>
                      <Ionicons name="time-outline" size={20} color={colors.muted} />
                    </View>
                  )}

                  <View style={styles.body}>
                    <Text style={styles.title} numberOfLines={1}>
                      {template.title || 'Untitled'}
                    </Text>
                    <View style={styles.actions}>
                      <Pressable
                        onPress={() => openEdit(template)}
                        style={styles.iconBtn}
                        accessibilityRole="button"
                        accessibilityLabel={`Edit ${template.title}`}
                      >
                        <Ionicons name="pencil" size={15} color={colors.muted} />
                      </Pressable>
                      <Pressable
                        onPress={() => deleteTemplate(template.id, template.title)}
                        style={styles.iconBtn}
                        accessibilityRole="button"
                        accessibilityLabel={`Delete ${template.title}`}
                      >
                        <Ionicons name="trash-outline" size={15} color={colors.muted} />
                      </Pressable>
                    </View>
                  </View>
                </View>
              )
            })}
          </View>
        )}
      </ScrollView>

      <FAB onPress={openAdd} />

      <AddTaskSheet
        visible={sheetOpen}
        mode={editing ? 'edit' : 'add'}
        initialTitle={editing?.title ?? ''}
        initialTime={editing?.task_time ?? ''}
        onSubmit={submit}
        onClose={closeSheet}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.app },
  content: { padding: spacing.lg, paddingBottom: 120, gap: spacing.md },
  section: { gap: 6 },
  h2: { fontSize: 24, fontWeight: 800, letterSpacing: -0.4, color: colors.ink },
  list: { gap: spacing.md },
  templateCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  badge: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeEmpty: { backgroundColor: colors.app },
  badgeTime: { fontSize: 13, fontWeight: '700' },
  badgePeriod: { fontSize: 10, fontWeight: '600', marginTop: 1 },
  body: { flex: 1, minWidth: 0 },
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
    marginLeft: -6,
  },
  iconBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  empty: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.line,
    backgroundColor: colors.surface,
    paddingVertical: 48,
    paddingHorizontal: spacing.lg,
  },
  emptyText: { textAlign: 'center', fontSize: 13, color: colors.inkSoft },
})
