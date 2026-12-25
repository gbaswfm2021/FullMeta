import { drawScalarPlot } from "../shared/scalar-surface.js";

/** Render method-neutral scalar surfaces in a 3D coordinate domain. */
export function drawPlot3d(options = {}) { return drawScalarPlot({ ...options, dimension: 3 }); }
