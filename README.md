# Connector for Tally

A Windows app that runs next to TallyPrime. It reads the items, stock, customers and unpaid invoices
of the open company, shows them, and sends them to an app of yours. It reads about every
minute, less often when Tally is slow, and sends when something changed, or after 15 minutes.

- It only asks Tally to export. Nothing in Tally changes.
- It only makes calls: to Tally on the same computer, and out to your app over https. It opens
  nothing, so Tally and the office network stay closed to the internet.
- It belongs to no project. Any app can take what it sends.

It is a first version. Items and stock were read from a real TallyPrime in Educational Mode. Customers
and unpaid invoices were only tried with `test/stand-in.ts`, which is written from Tally's public
documentation. "Save as Excel" also saves the answers of Tally word for word, so that a difference can
be added to the stand-in.

## Connect an app

The app gives the person a JSON file, which they choose in the window:

    { "name": "Our app, Calicut", "url": "https://app.example.com/api/tally", "key": "a long secret" }

The url must start with https, except for an address inside the office. The connector keeps the key
locked with the login of the Windows user. It sends `Authorization: Bearer <key>` and JSON:

- `POST <url>/reading`, everything of the company, each time as a whole:

      {
        "company": "Trial Traders",
        "items": [{ "name": "", "group": "", "unit": "pcs", "stock": 5, "stockText": "5 pcs", "value": "10.00" }],
        "customers": [{ "name": "", "contact": "", "phone": "", "gstNumber": "", "address": "", "creditDays": 30, "balance": "1500.50" }],
        "bills": [{ "customer": "", "number": "", "day": "2026-12-01", "dueOn": "2026-12-31", "balance": "1500.50" }]
      }

  `stock` is null when Tally writes it in two units. A balance is what the customer owes, and below
  zero for an advance. `day` and `dueOn` can be empty.

- `POST <url>/problem`, when Tally could not be read: `{ "say": "Nothing answers at ..." }`

Any 2xx answer is fine. 401 means that the key was taken back, and the connector stops sending. For
other answers it shows the `message` of a JSON body and tries again after a minute.

## Work on it

- `pnpm start` opens the window, on Mac and Linux too
- `pnpm test` tests the reading and sending, `pnpm test:window` the window, after `pnpm build`
- `pnpm installer` makes the Windows installer in `release`. GitHub makes it too, and tries it on
  Windows ("Connector for Windows")

The installer is not signed, so Windows warns about an unknown publisher.

## The writing trial

`pnpm run installer:trial` makes another program, "Connector for Tally Writing Trial". It stands beside
the connector and puts one stock change into a small test company, as a Stock Journal. It is not
part of the connector: the build stops when the connector could write.

- It writes only to a Tally on the same computer, while the typed test company is the only open one
  and has at most 100 items.
- Each change has an id, in the entry's text in Tally too. It is looked up before it is sent, so sending
  it again adds nothing.
- The form of the entry is not proven on a real Tally yet.
