# Publication style

Select Publication style to set typography, axis widths, title and legend scaling, grid color and line defaults. Choose another PlotStudio JSON as the style source to read its local publication settings at render time. Keep that file alongside the figure. Set absolute base font size and dimensions per page. Inherit line style uses the shared stroke and marker defaults. A series style overrides those line settings.

Add a series style and enter one row per case or generate cases from a discrete column. Use {} in labels for the case value. On curves choose Shared style and Sweep by. Without a sweep column use case in an expression such as py+case. Color scales control the range independently of the displayed bar.

Use Make appearance style on a drawing or plot. Select this style on other objects in Appearance style. Tick individual overrides to edit them locally. Reset overrides returns to the shared values. Definitions also offers + Appearance for a new set of properties. Series styles map sweep values independently of appearance.

## Numeric sweeps

Choose + Sweep, a dataset and a discrete parameter column. Refresh before using Read sweep cases. Each case has an inclusion checkbox, colour, line and label. Automatic cases uses the actual values with defaults for new cases. A shared sweep can also drive global expressions using case. In plot expressions the sweep symbol gives the included values, so max(gain) follows the largest enabled gain when gain is the sweep symbol. For a first or last sample annotation choose an arrow, Anchor sample, Reference plot, case and label position. Label X and Y use data units or offsets in points. Suffix supplies any desired units.
