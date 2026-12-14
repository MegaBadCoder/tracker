export interface UserProfile {
  firstName: string
  lastName?: string
  email?: string
  photoUrl?: string
  phone?: string
  timezone?: string
  daySnapshotTime?: string | null
  language?: string
  firstDayOfWeek?: number
  hasEmailAuth?: boolean
}
