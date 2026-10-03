export const colors = {
  app: '#EEF1EC',
  surface: '#FFFFFF',
  ink: '#10190F',
  inkSoft: '#6B7A6F',
  muted: '#9AA79E',
  line: '#E6EAE5',
  brand: '#22C55E',
  brandStrong: '#16A34A',
  brandSoft: '#E8F5EC',
  danger: '#EF4444',
  dangerSoft: '#FEF2F2',
  success: '#22C55E',
  successSoft: '#F0FDF4',
} as const

// Rotating pastel tones for the task time badge (matches the web redesign).
export const badgePalette = [
  { bg: '#DBEAFE', fg: '#2563EB' },
  { bg: '#FDECCF', fg: '#D97706' },
  { bg: '#FBDFE4', fg: '#DB2777' },
  { bg: '#ECE1FB', fg: '#7C3AED' },
] as const

export const radius = {
  sm: 10,
  md: 16,
  lg: 24,
  pill: 999,
} as const

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 28,
} as const
