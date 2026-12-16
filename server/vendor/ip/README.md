# Local IP validation patch

This is a small, locally maintained fork of the MIT-licensed ip@2.0.1 package.

It applies strict Node.js IP parsing and canonical address normalization before isPublic() performs private-range checks. Invalid, ambiguous, loopback, private, and link-local inputs fail closed. The patch is covered by server/test/ip-classification.test.js.

The patch is based on upstream hardening work in indutny/node-ip pull request #144, commit 934fade. The upstream PR was not merged when this fork was prepared, so the fork is pinned locally and must be revisited when an official fixed release is published.
