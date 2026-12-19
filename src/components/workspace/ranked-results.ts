/** Keep only the best visible results. Insert after equal keys to preserve traversal order. */
export function insertRanked<T>(
  results: T[],
  item: T,
  limit: number,
  compare: (left: T, right: T) => number,
): void {
  if (limit <= 0) return
  let high = results.length
  if (high === limit && compare(item, results[high - 1]) >= 0) return
  let low = 0
  while (low < high) {
    const mid = (low + high) >>> 1
    if (compare(item, results[mid]) < 0) high = mid
    else low = mid + 1
  }
  results.splice(low, 0, item)
  if (results.length > limit) results.pop()
}
