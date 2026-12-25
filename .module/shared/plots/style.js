export const plot1dColors = Object.freeze(["#58d2bd", "#ffad5c", "#83b8ff", "#e68bff", "#f6d365", "#f57f7f", "#a6df8a"]);

export const escapeHtml = (value) => String(value ?? "").replace(/[&<>\"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[character]);
const seriesColor = (index) => index < plot1dColors.length ? plot1dColors[index] : `hsl(${((index - plot1dColors.length) * 137.508 + 24) % 360} 76% 68%)`;
export const plot1dColor = seriesColor;
