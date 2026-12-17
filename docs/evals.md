# Answer evals

`apps/api/evals/cases.json` holds 34 questions over the sample documents and a
generated 20,000-token manual. They cover facts, tables, versions, false
premises, missing information, prompt injection, follow-ups, a model switch in
the middle of a chat, and routing.

`hard-cases.json` holds 63 much harder ones over two fictional health policies
and an amendment: several facts in one question, everyday words the document
never uses, sums that need two or three clauses, exceptions, look-alike
insurers, long tables, Hindi and typos. `holdout-cases.json` holds 16 questions
on a lease. Never tune against that set: it shows whether a change helps
documents nobody planned for. Each case has an `expected` answer for reading by
hand, because a pattern can pass a poor answer or fail a good one.

`multi-cases.json` (20 questions over 12 contracts, an amendment and a side letter) and
`multi-holdout-cases.json` (12 questions over 9 job offers and a revision) ask for the
same facts from every document. Some correct answers fail the pattern checks because of
layout, and some fail only the "not retrieved" check, so read the failures before
trusting the score.

The script uploads and deletes documents, so it only runs against an API in
sandbox mode. Use a throwaway database:

```bash
docker run -d --name groundly-eval-pg -p 127.0.0.1:55432:5432 \
  -e POSTGRES_USER=groundly -e POSTGRES_PASSWORD=groundly_dev -e POSTGRES_DB=groundly \
  pgvector/pgvector:pg16

# Terminal 1
LOCAL_DOCKER_SANDBOX=true NEON_AUTH_BASE_URL= AWS_ENDPOINT_URL_S3= \
CHAT_MAX_MESSAGES_PER_MINUTE=1000 DEMO_MAX_TOKENS_PER_USER=5000000 \
DEMO_MAX_MESSAGES_PER_DAY=5000 DEMO_MAX_UPLOADS_PER_DAY=5000 \
DATABASE_URL=postgresql://groundly:groundly_dev@127.0.0.1:55432/groundly \
DEMO_GOOGLE_API_KEY=... pnpm dev:api

# Terminal 2
EVAL_LABEL=my-change pnpm eval
```

| Variable | Meaning |
| --- | --- |
| `EVAL_MODEL`, `EVAL_SECOND_MODEL` | Model to score, and the one used for the switch case |
| `EVAL_SUITE` | Case file, default `cases.json` |
| `EVAL_ONLY` | Comma-separated case ids |
| `EVAL_MIN_PASS_RATE` | Exit with an error below this rate, or if a `critical` case fails |
| `EVAL_DELAY_MS` | Pause between questions, for keys with low rate limits |

Results go to `apps/api/evals/results/` (not committed). Compare pass rate,
`retrievalHits` and `totalTokens` with the previous run. Model output varies, so
rerun a case before treating one flip as a regression.

A run costs real money: about $0.25 for `cases.json` and $0.85 for
`hard-cases.json` on `gemini-4-hydrogen`. Use a key with its own spending limit,
not the one the live site uses, or a long session can throttle real users.
