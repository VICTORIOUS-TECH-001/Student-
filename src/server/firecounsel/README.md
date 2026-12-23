# Shared Fire Counsel code

These files are unchanged copies from the Fire Counsel repository
(`backend/src/services/`), so both sites read and write learner memory, mastery,
review cards and AI limits by the same rules on the same database:

- `learning/*`, `intelligence/*`, `ai/quota.js`, `materialAccess.js`

`ai/providers.js` is the one exception: it holds only the error class the copies
import. When Fire Counsel changes one of these files, copy it here again.
