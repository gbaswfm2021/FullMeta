# Metal optical constants

FullMeta RCWA 3.0.3

`johnson-christy.json` contains room-temperature measurements from P. B. Johnson and R. W. Christy, [Optical Constants of the Noble Metals](https://doi.org/10.1103/PhysRevB.6.4370), Phys. Rev. B 6, 4370 (1972).

The [refractiveindex.info database](https://doi.org/10.1038/s41597-023-02898-2) distributes the numerical data under CC0. The source tables are [Au](https://raw.githubusercontent.com/polyanskiy/refractiveindex.info-database/main/database/data/main/Au/nk/Johnson.yml), [Ag](https://raw.githubusercontent.com/polyanskiy/refractiveindex.info-database/main/database/data/main/Ag/nk/Johnson.yml) and [Cu](https://raw.githubusercontent.com/polyanskiy/refractiveindex.info-database/main/database/data/main/Cu/nk/Johnson.yml).

Each array has 49 rows of vacuum wavelength in µm, real index and positive extinction coefficient. The engine embeds the data at build time. Rebuild it after editing the tables.
