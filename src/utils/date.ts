const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
]

const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/** Local (device) day as "YYYY-MM-DD". */
export function todayKey(d: Date = new Date()): string {
  return dateKey(d.getFullYear(), d.getMonth(), d.getDate())
}

/** True when the "YYYY-MM-DD" key is before today (ISO strings compare safely). */
export function isPastDate(key: string, now = new Date()): boolean {
  return Boolean(key) && key < todayKey(now)
}

export function isDateKey(key: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(key) && todayKey(parseDateKey(key)) === key
}

export function dateKey(year: number, monthIndex: number, day: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** "Thursday, Oct 2" — short weekday + abbreviated month + day. */
export function formatDayShort(key: string): string {
  const dt = parseDateKey(key)
  const monthsShort = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ]
  return `${WEEKDAYS[dt.getDay()]}, ${monthsShort[dt.getMonth()]} ${dt.getDate()}`
}

/** "Thursday, October 1" */
export function formatDateLabel(key: string): string {
  const dt = parseDateKey(key)
  return `${WEEKDAYS[dt.getDay()]}, ${MONTHS[dt.getMonth()]} ${dt.getDate()}`
}

/** "October 2025" */
export function formatMonthLabel(year: number, monthIndex: number): string {
  return `${MONTHS[monthIndex]} ${year}`
}

export function weekdaysShort(): string[] {
  return WEEKDAYS_SHORT
}

export function daysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate()
}

/** 0 (Sun) .. 6 (Sat) for the 1st of the month. */
export function firstWeekday(year: number, monthIndex: number): number {
  return new Date(year, monthIndex, 1).getDay()
}

/** "14:30" -> { time: "2:30", period: "PM" }; null when empty/invalid. */
export function splitTimeLabel(time: string): { time: string; period: string } | null {
  if (!time) return null
  const [h, m] = time.split(':').map(Number)
  if (Number.isNaN(h) || Number.isNaN(m)) return null
  return {
    time: `${h % 12 || 12}:${String(m).padStart(2, '0')}`,
    period: h >= 12 ? 'PM' : 'AM',
  }
}

export function formatSyncTime(ts: string): string {
  const input = new Date(ts)
  const now = new Date()
  const diffMs = now.getTime() - input.getTime()
  const diffMin = Math.floor(diffMs / 60000)

  if (diffMin < 1) return 'just now'
  if (diffMin < 2) return '1 min ago'
  if (diffMin < 60) return `${diffMin} mins ago`
  const diffHours = Math.floor(diffMin / 60)
  if (diffHours < 24) return `${diffHours} hour${diffHours === 1 ? '' : 's'} ago`
  const diffDays = Math.floor(diffHours / 24)
  return `${diffDays} day${diffDays === 1 ? '' : 's'} ago`
}

/** "14:30" -> "2:30 PM" ('' when empty). */
export function formatTimeAmPm(time: string): string {
  const parts = splitTimeLabel(time)
  return parts ? `${parts.time} ${parts.period}` : ''
}
