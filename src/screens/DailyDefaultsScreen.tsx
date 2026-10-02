import { useCallback, useState } from 'react'
import { Alert, FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useNavigation, useFocusEffect } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import FAB from '../components/FAB'
import AddTaskSheet from '../components/AddTaskSheet'
import * as repository from '../db/repository'
import type { TemplateRow } from '../db/types'
import type { MainStackParamList } from '../navigation/types'
import { colors, radius, spacing } from '../theme'
import { formatTimeAmPm } from '../utils/date'

export default function DailyDefaultsScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>()
  const insets = useSafeAreaInsets()
  const [templates, setTemplates] = useState<TemplateRow[]>([])
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editing, setEditing] = useState<TemplateRow | null>(null)

  const loadTemplates = useCallback(() => {
    setTemplates(repository.getTemplates())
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

  const openEdit = (tpl: TemplateRow) => {
    setEditing(tpl)
    setSheetOpen(true)
  }

  const closeSheet = () => {
    setSheetOpen(false)
    setEditing(null)
  }

  const submit = (title: string, time: string) => {
    const trimmed = title.trim()
    if (!trimmed && !time) return

    if (editing) {
      repository.updateTemplate(editing.id, { title: trimmed, taskTime: time })
    } else {
      repository.createTemplate({ title: trimmed, taskTime: time })
    }

    loadTemplates()
    closeSheet()
  }

  const deleteTemplate = (tpl: TemplateRow) => {
    Alert.alert('Remove default?', `Remove "${tpl.title}" from your daily defaults?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          repository.deleteTemplate(tpl.id)
          loadTemplates()
        },
      },
    ])
  }

  const renderTemplate = ({ item }: { item: TemplateRow }) => (
    <View style={styles.tplRow}>
      <View style={styles.tplContent}>
        <Text style={styles.tplTitle} numberOfLines={1}>
          {item.title || 'Untitled'}
        </Text>
        <Text style={styles.tplTime}>
          {item.task_time ? formatTimeAmPm(item.task_time) : 'All day'}
        </Text>
      </View>
      <Pressable
        onPress={() => openEdit(item)}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={`Edit ${item.title}`}
        style={styles.actionBtn}
      >
        <Ionicons name="pencil" size={16} color={colors.inkSoft} />
      </Pressable>
      <Pressable
        onPress={() => deleteTemplate(item)}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={`Delete ${item.title}`}
        style={styles.actionBtn}
      >
        <Ionicons name="trash-outline" size={16} color={colors.danger} />
      </Pressable>
    </View>
  )

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable
          onPress={() => navigation.goBack()}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Ionicons name="chevron-back" size={22} color={colors.ink} />
        </Pressable>
        <Text style={styles.headerTitle}>Daily defaults</Text>
        <View style={styles.backBtn} />
      </View>

      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: 120 + insets.bottom }]}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.intro}>
          These tasks appear on every day when you open it. Add a default below, or tap a row
          to edit or remove it.
        </Text>

        {templates.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>No daily defaults yet — tap + to add one.</Text>
          </View>
        ) : (
          <View style={styles.listCard}>
            <FlatList
              data={templates}
              keyExtractor={(item) => item.id}
              renderItem={renderTemplate}
              scrollEnabled={false}
              ItemSeparatorComponent={() => <View style={styles.line} />}
            />
          </View>
        )}

        <Text style={styles.footer}>
          Defaults are stored on this device and expanded into your daily task list as you
          open each day.
        </Text>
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  backBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  headerTitle: { fontSize: 16, fontWeight: 800, color: colors.ink },
  content: { padding: spacing.lg, gap: spacing.md },
  intro: { fontSize: 13, color: colors.inkSoft, lineHeight: 19 },
  listCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
  },
  tplRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  tplContent: { flex: 1, minWidth: 0, gap: 2 },
  tplTitle: { fontSize: 15, fontWeight: 600, color: colors.ink },
  tplTime: { fontSize: 12, color: colors.inkSoft },
  actionBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  line: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginHorizontal: spacing.lg },
  empty: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.line,
    paddingVertical: 48,
    paddingHorizontal: spacing.lg,
  },
  emptyText: { fontSize: 13, color: colors.inkSoft, textAlign: 'center' },
  footer: { fontSize: 11, color: colors.inkSoft, textAlign: 'center', lineHeight: 16 },
})
