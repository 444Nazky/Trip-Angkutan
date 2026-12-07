import { dayKeyWib, type ReportFilters } from './trips'

/** Filter default dashboard: 15 hari terakhir (WIB). */
export function defaultReportFilters(): ReportFilters {
  const end = new Date()
  const start = new Date(end.getTime() - 14 * 24 * 60 * 60 * 1000)
  return {
    startDate: dayKeyWib(start.toISOString()),
    endDate: dayKeyWib(end.toISOString()),
  }
}

export function hasCompleteDateRange(filters: ReportFilters): boolean {
  return Boolean(filters.startDate && filters.endDate)
}
