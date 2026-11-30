# Rich cloud tasks

The public-facing PandaMami route is protected by its existing login. View shared synthetic results at /rich#strategies. Research mutations use the owner-private Rich Site. Keep that audience when deploying.

Use the Rich plugin tools checker_status, advance_checker and record_strategy. For cloud service access, retrieve this linked Site with Sites get_site. Send its service credential in OAI-Sites-Authorization to the platform live URL of this Rich project only. POST /internal/checker with Content-Type application/json and a JSON-RPC 2.0 body with id, method "tools/call" and params {name,arguments}. The response contains JSON in result.content[0].text. Check result.isError before accepting it. Keep the credential in memory. PandaMami guest access only permits reading the research status through its dashboard.

Each advance_checker call takes no arguments. It writes up to 32 scores in one transaction. Retries are safe. Read checker_status before and after an update, compare completed to total, and stop when the campaign is complete. Retry transient errors with backoff. If storage or access persistently fails, report the failing step.

For record_strategy pass name, url (the primary HTTPS source) and rules (plain-language guidance covering instruments, inputs, indicators, entry, exit, risk and target). Mark missing rules unspecified. Read the guide and recent discoveries for duplicates before saving and read back afterward. The inbox is a research record. Executable rules require versioned code and validation.

Candidate IDs and scores belong to the campaign version in worker/search.js. Bump it when modifying execution rules, ordering, parameters or input data. Previous campaign data remains retained.
