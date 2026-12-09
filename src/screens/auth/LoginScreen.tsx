import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useAuthStore } from '../../store/authStore'
import { colors, radius, spacing } from '../../theme'

export default function LoginScreen() {
  const [mode, setMode] = useState<'sign-in' | 'sign-up'>('sign-in')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const { error, clearError, signIn, signUp } = useAuthStore()

  const isSignIn = mode === 'sign-in'

  const toggleMode = () => {
    setMode((m) => (m === 'sign-in' ? 'sign-up' : 'sign-in'))
    clearError()
  }

  const canSubmit =
    email.trim().length > 0 &&
    password.length >= 6 &&
    (isSignIn || name.trim().length > 0)

  const onSubmit = async () => {
    if (submitting || !canSubmit) return
    clearError()
    setSubmitting(true)
    try {
      if (isSignIn) {
        await signIn(email.trim(), password)
      } else {
        await signUp(name.trim(), email.trim(), password)
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <ScrollView
      contentContainerStyle={styles.form}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <Text style={styles.title}>{isSignIn ? 'Welcome back' : 'Create your account'}</Text>

      {error ? <Text style={styles.error}>{error}</Text> : null}

      {mode === 'sign-up' && (
        <View>
          <Text style={styles.label}>Name</Text>
          <TextInput
            style={styles.input}
            placeholder="Jane Doe"
            value={name}
            onChangeText={setName}
            autoCapitalize="words"
            textContentType="name"
            returnKeyType="next"
          />
        </View>
      )}

      <View style={styles.field}>
        <Text style={styles.label}>Email</Text>
        <TextInput
          style={styles.input}
          placeholder="jane@example.com"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          textContentType="emailAddress"
          keyboardAppearance="dark"
          returnKeyType="next"
        />
      </View>

      <View style={styles.field}>
        <Text style={styles.label}>Password</Text>
        <View style={styles.passwordWrap}>
          <TextInput
            style={[styles.input, styles.passwordInput]}
            placeholder="&#8226;&#8226;&#8226;&#8226;&#8226;&#8226;&#8226;&#8226;"
            value={password}
            onChangeText={setPassword}
            secureTextEntry={!showPassword}
            autoCapitalize="none"
            autoCorrect={false}
            textContentType={isSignIn ? 'password' : 'newPassword'}
            returnKeyType="done"
          />
          <Pressable
            style={styles.eye}
            onPress={() => setShowPassword((visible) => !visible)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
          >
            <Ionicons
              name={showPassword ? 'eye-off-outline' : 'eye-outline'}
              size={20}
              color={colors.muted}
            />
          </Pressable>
        </View>
      </View>

      <Pressable
        style={[
          styles.primary,
          !canSubmit && styles.primaryDisabled,
          submitting && { opacity: 0.7 },
        ]}
        onPress={onSubmit}
        disabled={!canSubmit || submitting}
        accessibilityRole="button"
      >
        <Text style={styles.primaryText}>
          {submitting
            ? isSignIn
              ? 'Signing in…'
              : 'Creating account…'
            : isSignIn
              ? 'Sign In'
              : 'Create Account'}
        </Text>
      </Pressable>

      <Pressable onPress={toggleMode} accessibilityRole="button">
        <Text style={styles.link}>
          {isSignIn ? "Don't have an account? Sign Up" : 'Already have an account? Sign In'}
        </Text>
      </Pressable>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  form: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    justifyContent: 'center',
    gap: spacing.xl,
    padding: spacing.xl,
    backgroundColor: colors.app,
  },
  title: { fontSize: 28, fontWeight: 800, color: colors.ink, letterSpacing: -0.4 },
  field: { gap: spacing.xs },
  label: {
    fontSize: 12,
    fontWeight: 700,
    letterSpacing: 0.6,
    color: colors.inkSoft,
  },
  input: {
    height: 52,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    fontSize: 15,
    color: colors.ink,
  },
  passwordWrap: { position: 'relative', justifyContent: 'center' },
  passwordInput: { paddingRight: 48 },
  eye: {
    position: 'absolute',
    right: 12,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  error: { fontSize: 13, fontWeight: 600, color: colors.danger },
  primary: {
    height: 52,
    borderRadius: radius.md,
    backgroundColor: colors.brandStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryDisabled: { opacity: 0.4 },
  primaryText: { color: colors.surface, fontSize: 15, fontWeight: 700 },
  link: { fontSize: 14, fontWeight: 600, color: colors.brandStrong, textAlign: 'center' },
})
