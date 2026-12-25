# Parameters and variables
A parameter supplies a scalar such as a scale or reference. A variable defines a derived quantity. Both have a symbol, expression and optional unit. Define dependencies first. Select a variable to highlight dependent layers. Unit text is descriptive.

Examples include `data['frequency']`, `r+1j*i`, `abs(t)**2`, `array([0,1])`, `column(records,'width')` and `reshape(values,[128,128])`. Slices use zero-based Python indices. The first and last row controls start at one.

Functions include real, imag, abs, angle (radians), hypot, exp, log, sqrt, sin, cos, min, max, cummin, mean, where and linspace. Use pi for the circular constant.

Click ƒ beside an expression to inspect nested source fields and insert one with an operation. Refresh to populate the browser. Example: abs(response)**2. Integral uses unit sample spacing. For domain integrals, choose Evaluations.
