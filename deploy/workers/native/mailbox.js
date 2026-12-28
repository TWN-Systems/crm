export function stripHtmlToText(html) {
	if (!html) return "";
	return html
		.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
		.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

const concise = (x, n = 200) =>
	typeof x === "string" ? x.trim().slice(0, n) : "";
export function incoming(row, domain) {
	const nexus = row.direction === "inbound" && row.targetId;
	if (
		!domain ||
		(row.direction && row.direction !== "inbound") ||
		(row.folder_id && row.folder_id !== "inbox")
	)
		throw Error("inbound only");
	const recipient = concise(row.recipient || row.to);
	if (
		(!nexus || recipient) &&
		(!recipient.toLowerCase().endsWith("@" + domain) ||
			!/^([^@,;\s]+)@[^@,;\s]+$/.test(recipient))
	)
		throw Error("wrong mailbox");
	const sender = concise(row.from || row.sender),
		subject = concise(row.subject),
		id = concise(row.message_id || row.messageId || row.id, 320);
	if (!id || !sender || !subject || (!recipient && !nexus))
		throw Error("missing metadata");
	const body = stripHtmlToText(concise(row.body, 5000)).slice(0, 1800);
	const line = subject + " " + body;
	const lane = /security|vulnerability|data breach/i.test(line)
		? "security"
		: /invoice|refund|billing/i.test(line)
			? "billing"
			: /broken|error|problem|outage|help|support/i.test(line)
				? "support"
				: /quote|demo|pricing|purchase|enterprise|pilot/i.test(line)
					? "sales"
					: "review";
	return {
		id,
		subject,
		sender,
		recipient,
		lane,
		body,
		thread: concise(
			row.thread_id || row.targetId || row.in_reply_to || id,
			320,
		),
		date: concise(row.date || row.createdAt, 60),
		origin: nexus ? "Nexus" : "Agentic Inbox",
	};
}
