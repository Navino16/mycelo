# @mycelo/core

## 0.1.0

First release of the core. It is tagged and released on GitHub, not published to npm.

### Added
- The admin interface shows the core's version in the sidebar foot, next to the uptime.
- The setup screen shows the core's version beside the host; `GET /api/setup` serves it while
  no account exists.
- Every screen opens on a shared page header, which carries the language and theme controls on a
  phone; on desktop those controls move to the sidebar foot.
- A role holding every right shows as a fraction of the total (`21/21`).
- Rows in the plugin attention table, the registry browser and the roles list open their detail
  as a whole, not only through the chevron.
- The setup's password confirmation field has its own reveal button.
- A person's detail shows when the person was first seen (`first seen`).
- A source's error detail is shown under the source, and in the registry browser's alert.
- The scope table has named column headers.
- The guided card on the overview stays while setup steps remain, with its own heading once
  something is installed; the registry step counts only enabled sources other than the local one.

### Changed
- The `Vue d’ensemble` entry is now `Aperçu`, and the top chrome bar is gone.
- Sentences that explained the interface to itself are removed.
- A role's delete button moved into its editor.
- The roles list's phone row reads name and holders, then the command count and wildcards.
- The plugins section headers count disabled plugins, and no longer claim every plugin germinated
  when some are disabled, dormant or pending.
- Installed and not-installed registry offers are visually distinct: an update stays green, a
  healthy install uses the default text colour, a dormant or disabled one is amber.
- The health card stretches to the height of its row, and the phone layout clears the tab bar.
- The person detail balances its columns when one identity faces many rights.

### Fixed
- An empty-string default in a plugin's settings schema is treated as no default.
