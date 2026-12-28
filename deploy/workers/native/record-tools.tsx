"use client";
import { Button } from "@crm/ui/components/button";
import { Input } from "@crm/ui/components/input";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspaceSlug } from "@/lib/use-workspace-url";
type State = {
	files: { id: string; name: string }[];
	tasks: {
		id: string;
		rev: number;
		data: { name: string; done: string; type: string; due: string };
	}[];
	stages: { rev: number; stage: string; at: string; reason: string }[];
	items: string[];
};
export function Tools({
	id,
	mode,
}: {
	id: string;
	mode: "agent" | "activity" | "files";
}) {
	const brand = useWorkspaceSlug();
	const root = "/api/" + brand;
	const [name, setName] = useState("");
	const [due, setDue] = useState("");
	const [task, setTask] = useState("");
	const review = useQuery<{
		job: string;
		decision: string | null;
		expires: number;
	} | null>({
		queryKey: ["review", brand, id],
		enabled: mode === "agent",
		refetchInterval: (q) =>
			q.state.data && !q.state.data.decision ? 15000 : false,
		queryFn: async () => {
			const result = await fetch(root + "/reviews", {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"x-crm-action": "write",
				},
				body: JSON.stringify({ op: "status", id }),
			});
			if (!result.ok) throw Error("Review unavailable");
			return result.json();
		},
	});
	const [busy, setBusy] = useState(false);
	const state = useQuery<State>({
		queryKey: ["record-tools", brand, id],
		queryFn: async () => {
			const res = await fetch(root + "/record/" + id);
			if (!res.ok) throw Error("Could not read this record");
			return res.json();
		},
	});
	async function run(body: object | File, path = "", filename = "") {
		if (busy) return;
		setBusy(true);
		try {
			const file = body instanceof File;
			const res = await fetch(root + path, {
				method: "POST",
				headers: {
					"x-crm-action": "write",
					...(file
						? { "x-record": id, "x-name": filename }
						: { "content-type": "application/json" }),
				},
				body: file ? body : JSON.stringify(body),
			});
			if (!res.ok) throw Error((await res.json()).error || "Save failed");
			setName("");
			setDue("");
			await state.refetch();
			if (path === "/reviews") await review.refetch();
			toast.success("Saved");
		} catch (e) {
			toast.error(e instanceof Error ? e.message : "Save failed");
		} finally {
			setBusy(false);
		}
	}
	function create(task: string, type = "TASK") {
		return run({
			action: "save",
			kind: "activity",
			id: crypto.randomUUID(),
			rev: 0,
			data: {
				type,
				name: task,
				relatedId: id,
				due: type === "TASK" ? due : "",
			},
		});
	}
	if (!state.data)
		return (
			<p className="p-4">
				{state.isError ? "Unable to load record" : "Loading…"}
			</p>
		);
	const { files, items, tasks, stages } = state.data;
	return (
		<div className="grid gap-4 p-4 text-sm">
			{mode === "agent" && (
				<>
					<h3 className="font-medium">Telos and Codex review</h3>
					<p>
						Share stage, missing field names, days to close and counts with your
						connected agent for 30 minutes. No file contents or contact details.
					</p>
					{review.data ? (
						<>
							<p>
								{review.data.decision || "Waiting for your connected agent"}
							</p>
							{review.data.decision && (
								<Button
									disabled={
										busy ||
										tasks.some(
											(t) =>
												t.data.name === review.data?.decision && !t.data.done,
										)
									}
									onClick={() => create(review.data!.decision!)}
								>
									Approve internal task
								</Button>
							)}
							<Button
								disabled={busy}
								variant="outline"
								onClick={() => run({ op: "cancel", id }, "/reviews")}
							>
								Clear review
							</Button>
						</>
					) : (
						<>
							<Input
								placeholder="Optional Nexus task ID"
								maxLength={100}
								value={task}
								onChange={(e) => setTask(e.target.value)}
							/>
							<Button
								disabled={busy || review.isPending || review.isError}
								onClick={() =>
									run({ op: "queue", id, task: task.trim() }, "/reviews")
								}
							>
								Queue agent review
							</Button>
						</>
					)}
					<h3 className="font-medium">Record review</h3>
					<p>
						Local rules check missing information and overdue dates. Adding a
						task keeps it internal.
					</p>
					{items.map((item) => (
						<div key={item} className="grid gap-2">
							<p>{item}</p>
							<Button
								disabled={
									busy ||
									tasks.some((t) => t.data.name === item && !t.data.done)
								}
								onClick={() => create(item)}
							>
								Add internal task
							</Button>
						</div>
					))}
					<Button variant="outline" onClick={() => state.refetch()}>
						Run review again
					</Button>
				</>
			)}
			{mode === "activity" && (
				<>
					<Input
						placeholder="Task or note"
						value={name}
						maxLength={180}
						onChange={(e) => setName(e.target.value)}
					/>
					<Input
						type="date"
						aria-label="Task due date"
						value={due}
						onChange={(e) => setDue(e.target.value)}
					/>
					<div className="flex gap-2">
						<Button
							disabled={busy || !name.trim()}
							onClick={() => create(name)}
						>
							Add task
						</Button>
						<Button
							disabled={busy || !name.trim()}
							variant="outline"
							onClick={() => create(name, "NOTE")}
						>
							Add note
						</Button>
					</div>
					{tasks.map((t) => (
						<div className="grid gap-1" key={t.id}>
							<span>
								{t.data.name} {t.data.due}
							</span>
							{t.data.type === "TASK" && (
								<Button
									variant="outline"
									disabled={busy}
									onClick={() =>
										run({
											action: "save",
											kind: "activity",
											id: t.id,
											rev: t.rev,
											data: { ...t.data, done: t.data.done ? "" : "yes" },
										})
									}
								>
									{t.data.done ? "Reopen" : "Complete"}
								</Button>
							)}
						</div>
					))}
					{stages.length > 0 && <h3 className="font-medium">Stage history</h3>}
					{stages.map((s) => (
						<p key={s.rev}>
							{s.stage.replaceAll("_", " ")} · {new Date(s.at).toLocaleString()}{" "}
							{s.reason}
						</p>
					))}
				</>
			)}
			{mode === "files" && (
				<>
					<p>Private attachments · 5 MB per file</p>
					<Input
						aria-label="Upload attachment"
						type="file"
						disabled={busy}
						onChange={(e) => {
							const f = e.target.files?.[0];
							if (f) {
								if (f.size > 5000000) toast.error("Maximum file size is 5 MB");
								else
									void run(
										f,
										"/files",
										f.name.replace(/[^a-zA-Z0-9._ -]/g, "_").slice(-100),
									);
							}
							e.target.value = "";
						}}
					/>
					{files.map((f) => (
						<div className="flex items-center justify-between gap-2" key={f.id}>
							<a
								className="truncate underline"
								href={root + "/files/" + f.id}
								download
							>
								{f.name}
							</a>
							<Button
								variant="outline"
								disabled={busy}
								onClick={() => {
									if (confirm("Remove " + f.name + "?"))
										void run({ remove: f.id }, "/files/" + f.id);
								}}
							>
								Remove
							</Button>
						</div>
					))}
				</>
			)}
		</div>
	);
}
