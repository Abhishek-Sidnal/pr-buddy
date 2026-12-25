# Importer

The importer reads the suppliers' price lists once a day.

## Running it by hand

1. Put the price list in `data/incoming`. The name does not matter; the extension must be `.csv`.
2. Run `npm run import`.
3. Look at `data/report.txt`. It lists every line that was refused, and why.

Running it twice with the same file is safe: a price that has not changed is skipped.
