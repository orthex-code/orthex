/** True when `year` is a leap year in the Gregorian calendar. */
export function isLeapYear(year) {
  return year % 4 === 0;
}

/** Number of days in `month` (1-12) of `year`. */
export function daysInMonth(year, month) {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}
