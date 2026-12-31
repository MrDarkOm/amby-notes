import type { LayoutLeafItem, LayoutSplitDivider } from "./split-tree"

export function dividerStyle(divider: LayoutSplitDivider) {
  const isHorizontal = divider.direction === "horizontal"
  const topInsetPx = isHorizontal && divider.crossStart <= 0.01 ? 44 : 0
  const bottomInsetPx = isHorizontal && divider.crossStart + divider.crossLength >= 99.9 ? 8 : 0

  return isHorizontal
    ? {
        left: `${divider.position}%`,
        top: topInsetPx
          ? `calc(${divider.crossStart}% + ${topInsetPx}px)`
          : `${divider.crossStart}%`,
        height:
          topInsetPx + bottomInsetPx > 0
            ? `calc(${divider.crossLength}% - ${topInsetPx + bottomInsetPx}px)`
            : `${divider.crossLength}%`,
        width: "8px",
        transform: "translateX(-50%)",
      }
    : {
        left: `${divider.crossStart}%`,
        top: `calc(${divider.position}% - 4px)`,
        width: `${divider.crossLength}%`,
        height: "8px",
        transform: "translateY(-50%)",
      }
}

export function paneStyle(rect: LayoutLeafItem["rect"]) {
  return { left: `${rect.x}%`, top: `${rect.y}%`, width: `${rect.w}%`, height: `${rect.h}%` }
}
