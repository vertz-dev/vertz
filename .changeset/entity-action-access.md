---
'@vertz/server': patch
---

Custom entity actions now load their row with the same tenant filter as `get`, so a record-level action on a row outside the caller's tenant returns 404. `rules.entitlement()` is now evaluated in custom entity actions and service actions; previously it always denied there.
