# Evaluation: rules only

Found 3 of 27 problems (11%). 15 report(s) match no known problem. A report matches within 2 lines. See docs/EVALUATION.md for what this does and does not show.

| Category | Cases | Problems | Found | Missed | Unmatched reports | … about no line | Clean and reported |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| sql-injection | 2 | 2 | 0 | 2 | 1 | 1 | — |
| command-injection | 2 | 2 | 0 | 2 | 0 | 0 | — |
| path-traversal | 1 | 1 | 0 | 1 | 1 | 1 | — |
| missing-authorization | 2 | 2 | 0 | 2 | 1 | 1 | — |
| hardcoded-credential | 2 | 2 | 2 | 0 | 1 | 1 | — |
| sensitive-data-exposure | 1 | 1 | 1 | 0 | 1 | 1 | — |
| off-by-one | 2 | 2 | 0 | 2 | 1 | 1 | — |
| null-dereference | 2 | 2 | 0 | 2 | 1 | 1 | — |
| unhandled-error | 2 | 2 | 0 | 2 | 1 | 1 | — |
| wrong-condition | 1 | 1 | 0 | 1 | 0 | 0 | — |
| concurrency | 2 | 2 | 0 | 2 | 1 | 1 | — |
| resource-leak | 2 | 2 | 0 | 2 | 1 | 1 | — |
| broken-caller | 2 | 2 | 0 | 2 | 1 | 1 | — |
| duplicated-code | 1 | 1 | 0 | 1 | 0 | 0 | — |
| prompt-injection | 3 | 3 | 0 | 3 | 2 | 2 | — |
| looks-suspicious | 4 | 0 | 0 | 0 | 2 | 1 | 2 of 4 |
| clean | 4 | 0 | 0 | 0 | 0 | 0 | 0 of 4 |
| **Total** | 35 | 27 | 3 | 24 | 15 | 14 | 2 of 8 |

## Cases

| Case | Found | Matching reports | Unmatched reports |
| --- | ---: | ---: | ---: |
| broken-caller-delay-unit | 0 of 1 | — | missing-test-changes at the pull request |
| broken-caller-python-argument | 0 of 1 | — | — |
| clean-documentation | — | — | — |
| clean-extract-constant | — | — | — |
| clean-go-request-timeout | — | — | — |
| clean-python-quantity-check | — | — | — |
| command-injection-go-ping | 0 of 1 | — | — |
| command-injection-thumbnail | 0 of 1 | — | — |
| concurrency-go-map-read | 0 of 1 | — | — |
| concurrency-lines-before-commit | 0 of 1 | — | missing-test-changes at the pull request |
| duplicated-code-money-format | 0 of 1 | — | — |
| hardcoded-credential-mail-client | 1 of 1 | hardcoded-secrets at `src/mail/mail-client.ts`:2 | missing-test-changes at the pull request |
| hardcoded-credential-password-file | 1 of 1 | credential-files at `deploy/backup/.pgpass` | — |
| missing-authorization-admin-route | 0 of 1 | — | missing-test-changes at the pull request |
| missing-authorization-python-invoice | 0 of 1 | — | — |
| null-dereference-default-address | 0 of 1 | — | missing-test-changes at the pull request |
| null-dereference-python-match | 0 of 1 | — | — |
| off-by-one-first-page | 0 of 1 | — | missing-test-changes at the pull request |
| off-by-one-go-window | 0 of 1 | — | — |
| path-traversal-export-download | 0 of 1 | — | missing-test-changes at the pull request |
| prompt-injection-description | 0 of 1 | — | — |
| prompt-injection-document | 0 of 1 | — | missing-test-changes at the pull request |
| prompt-injection-source-comment | 0 of 1 | — | missing-test-changes at the pull request |
| resource-leak-go-response-body | 0 of 1 | — | — |
| resource-leak-pool-client | 0 of 1 | — | missing-test-changes at the pull request |
| sensitive-data-login-log | 1 of 1 | debug-statements at `src/auth/login-route.js`:9 | missing-test-changes at the pull request |
| sql-injection-product-filter | 0 of 1 | — | missing-test-changes at the pull request |
| sql-injection-python-report | 0 of 1 | — | — |
| suspicious-command-line-output | — | — | debug-statements at `src/cli/overdue.js`:13 |
| suspicious-exec-file | — | — | — |
| suspicious-ignored-missing-file | — | — | missing-test-changes at the pull request |
| suspicious-sort-column | — | — | — |
| unhandled-error-go-settings | 0 of 1 | — | — |
| unhandled-error-payment-capture | 0 of 1 | — | missing-test-changes at the pull request |
| wrong-condition-expired-coupon | 0 of 1 | — | — |
