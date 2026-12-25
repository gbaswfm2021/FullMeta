const maxSamples = 2000;
const defaultPoints = 11;
const numericText = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

export const emptySweep = Object.freeze({
  symbol: '', start: '', stop: '', points: null, wavelength: '', useWavelengthRange: false,
  secondSymbol: '', secondStart: '', secondStop: '', secondPoints: '11', twoParameters: false,
});

export const defaultAngleSweep = Object.freeze({ start: '0', stop: '60', points: '13', wavelength: '' });

export function angleSweepView(setup, draft, disabled) {
  const midpoint = setup.wavelengthStartUm / 2 + setup.wavelengthEndUm / 2;
  const defaultWavelength = Number.isFinite(midpoint) ? Number(midpoint.toPrecision(12)) : null;
  const startDeg = number(draft.start), stopDeg = number(draft.stop), points = number(draft.points);
  const wavelengthUm = draft.wavelength.trim() ? number(draft.wavelength) : defaultWavelength;
  let issue = '';
  if (![startDeg, stopDeg].every(angle => angle > -90 && angle < 90) || startDeg === stopDeg) {
    issue = 'Enter two distinct angles strictly between −90° and 90°.';
  } else if (!Number.isInteger(points) || points < 2 || points > maxSamples) {
    issue = `Enter a whole number of angle points from 2 to ${maxSamples}.`;
  } else if (!Number.isFinite(wavelengthUm) || wavelengthUm <= 0) {
    issue = 'Enter a positive vacuum wavelength.';
  }
  return { draft, defaultWavelength, disabled, issue,
    configuration: issue ? null : { startDeg, stopDeg, points, wavelengthUm } };
}

export function sweepView(parameters, study, draft, disabled) {
  const parameter = parameters.find(entry => entry.symbol === draft.symbol);
  const second = parameters.find(entry => entry.symbol === draft.secondSymbol && entry.symbol !== parameter?.symbol);
  const { wavelengthStartUm: first, wavelengthEndUm: last, wavelengthStepUm: step } = study;
  const center = first / 2 + last / 2;
  const defaultWavelength = Number.isFinite(center) ? Number(center.toPrecision(12)) : null;
  const roundoff = Math.min(8 * Number.EPSILON * last / step, 1e-7);
  const wavelengths = first > 0 && last >= first && step > 0 ? Math.floor((last - first) / step + roundoff) + 1 : 0;
  const wavelengthSweep = draft.useWavelengthRange && !draft.twoParameters;
  const limit = wavelengthSweep && wavelengths > 1 ? Math.floor(maxSamples / wavelengths) : maxSamples;
  const points = draft.points ?? String(Math.max(2, Math.min(defaultPoints, limit)));
  const count = number(points);
  let help = 'Enter a range in the parameter’s unit. A blank wavelength uses the midpoint of the wavelength study.';
  if (!parameters.length) help = 'Add a parameter in Definitions and reference it in the model.';
  else if (draft.twoParameters) {
    const total = count * number(draft.secondPoints);
    help = Number.isInteger(total) && total > 0
      ? `${total} grid points at one wavelength (maximum ${maxSamples}).`
      : `Choose two different parameters and a fixed wavelength (maximum ${maxSamples} grid points).`;
  } else if (wavelengthSweep) {
    help = wavelengths < 2 ? 'Set a wavelength range with at least two wavelengths in Study.'
      : `${wavelengths} wavelengths per parameter value.${Number.isInteger(count) && count >= 2 ? ` ${count * wavelengths} total samples (maximum ${maxSamples}).` : ''}`;
  }
  return {
    draft: { ...draft, symbol: parameter?.symbol ?? '', secondSymbol: second?.symbol ?? '', points },
    parameters, unit: parameter?.unit, secondUnit: second?.unit, defaultWavelength, help,
    disabled: disabled || !parameters.length,
  };
}

function number(raw) {
  return numericText.test(raw.trim()) ? Number(raw) : NaN;
}

function parameterRange(symbol, start, stop, points) {
  const from = number(start), to = number(stop), count = number(points);
  if (!symbol) throw new Error('Choose a parameter from Definitions.');
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === to) throw new Error('Enter two distinct finite parameter endpoints.');
  if (!Number.isInteger(count) || count < 2 || count > maxSamples) throw new Error(`Enter a whole number of points from 2 to ${maxSamples}.`);
  return { symbol, start: from, stop: to, points: count };
}

export function sweepConfiguration(view) {
  const { symbol, start, stop, points, wavelength, useWavelengthRange, twoParameters,
    secondSymbol, secondStart, secondStop, secondPoints } = view.draft;
  const range = parameterRange(symbol, start, stop, points);
  if (!twoParameters && useWavelengthRange) return { ...range, wavelengthSweep: true };
  const fixed = wavelength.trim() === '' ? view.defaultWavelength : number(wavelength);
  if (!Number.isFinite(fixed) || fixed <= 0) throw new Error('Enter a positive fixed wavelength.');
  if (twoParameters) {
    if (!secondSymbol || symbol === secondSymbol) throw new Error('Choose two different parameters from Definitions.');
    const secondParameter = parameterRange(secondSymbol, secondStart, secondStop, secondPoints);
    if (range.points * secondParameter.points > maxSamples) throw new Error(`The grid may contain at most ${maxSamples} points.`);
    return { ...range, wavelengthUm: fixed, secondParameter };
  }
  return { ...range, wavelengthUm: fixed };
}
