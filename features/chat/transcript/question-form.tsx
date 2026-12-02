"use client";
import { Fragment, useState, useSyncExternalStore, type FormEvent } from "react";
import { ChevronDown } from "lucide-react";
import { DictationInput, DictationTextarea } from "@/shared/forms/field-dictation-view";
import { cancelUpload, dismissUpload, getCompletedUploadResult, getServerUploadSnapshot, getUploadSnapshot, retryUpload, startUpload, subscribeUploads } from "@/shared/attachments/background-uploads";
import { MAX_ATTACHMENTS } from "@/shared/attachments/upload-limits";
import { Switch } from "@/shared/ui/switch";
import { ChatIcon } from "@/shared/references/chat-icon";
import { TaskListInput } from "@/shared/forms/task-list-input";
import { SecureBrowserLoginForm } from "@/features/auth/secure-browser-login-form";
import { QuestionFormFrame } from "@/features/chat/transcript/question-form-frame";
import { requiresProtectedCredentials } from "@/packages/mcp-gateway/src/policy/credential-question-policy.mjs";
import { cn } from "@/shared/ui/utils";
import {
  normalizeQuestionAnswers, previewQuestionValues, questionKey, questionType,
  optionValue, isQuestionVisible, questionSummary,
  QuestionValidationError, type PendingChatQuestion, type QuestionAnswers,
} from "@/features/chat/transcript/question-contract";

type Props = {
  form: PendingChatQuestion; chatId?: string; answers: string[]; custom: string[]; customActive: boolean[];
  disabled?: boolean; error?: string | null; fieldErrors?: Record<string, string>;
  onAnswersChange: (answers: string[]) => void;
  onCustomChange: (custom: string[]) => void;
  onCustomActiveChange: (active: boolean[]) => void;
  onSubmit: (result: QuestionAnswers & { uploadIds?: string[] }) => void;
  onCancel: () => void;
};
function selections(answer: string) {
  try { const value: unknown = JSON.parse(answer || "[]"); return Array.isArray(value) ? value : []; }
  catch { return []; }
}
export function QuestionForm({
  form, chatId, answers, custom, customActive, disabled, error, fieldErrors = {},
  onAnswersChange, onCustomChange, onCustomActiveChange, onSubmit, onCancel,
}: Props) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Array<{ id: string; name: string }>>([]);
  const [fileError, setFileError] = useState("");
  const tasks = useSyncExternalStore(subscribeUploads, getUploadSnapshot, getServerUploadSnapshot);
  const canAttach = form.ordinaryUploads && chatId;
  const uploadIds = files.map(({ id }) => getCompletedUploadResult(id)?.id);
  const uploadsPending = uploadIds.some(id => !id);
  function removeFile(id: string) {
    cancelUpload(id);
    dismissUpload(id);
    setFiles(current => current.filter(file => file.id !== id));
    setFileError("");
  }
  if(form.secureBrowserInput)return <SecureBrowserLoginForm form={form} disabled={disabled} error={error} onSubmit={onSubmit} onCancel={onCancel}/>;
  if(requiresProtectedCredentials(form))return <div role="alert" className="my-4 rounded-xl border border-border bg-background p-4 text-sm">
    <p>Enter credentials only in the protected login form. This older request is blocked. Start the login again.</p>
    <button type="button" disabled={disabled} onClick={onCancel} className="mt-3 min-h-11 underline">Close blocked request</button>
  </div>;
  const actual = form.questions.map((_, i) => customActive[i] ? custom[i] ?? "" : answers[i] ?? "");
  const values = previewQuestionValues(form.questions, actual);
  const previewReady = form.questions.every((q, i) => !isQuestionVisible(q, values) || q.required === false || (values[questionKey(q, i)] !== null && values[questionKey(q, i)] !== "" && (!Array.isArray(values[questionKey(q, i)]) || (values[questionKey(q, i)] as unknown[]).length > 0)));
  function update(index: number, value: string) {
    const next = [...answers]; next[index] = value; onAnswersChange(next);
    const key = questionKey(form.questions[index], index);
    setErrors(current => { const copy = { ...current }; delete copy[key]; return copy; });
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || uploadsPending) return;
    try {
      const result = normalizeQuestionAnswers(form.questions, actual);
      setErrors({});
      onSubmit({ ...result, ...(canAttach && files.length ? { uploadIds: uploadIds.filter((id): id is string => !!id) } : {}) });
    } catch (failure) {
      if (failure instanceof QuestionValidationError) {
        setErrors(failure.fieldErrors);
        const key = Object.keys(failure.fieldErrors)[0];
        const control = event.currentTarget.querySelector<HTMLElement>(`[data-field-key="${key}"] input, [data-field-key="${key}"] textarea, [data-field-key="${key}"] select, [data-field-key="${key}"] button`);
        control?.focus();
      }
    }
  }
  return (
    <QuestionFormFrame title={form.title} description={form.description} submitLabel={form.submitLabel} disabled={disabled} submitBlocked={uploadsPending} error={error} onSubmit={submit} onCancel={() => {
      files.forEach(({ id }) => removeFile(id));
      onCancel();
    }}>
      <div className={cn("grid min-w-0 grid-cols-1 gap-x-5 gap-y-5", form.columns === 2 && "sm:grid-cols-2")}>
        {form.questions.map((question, index) => {
          if (!isQuestionVisible(question, values)) return null;
          const key = questionKey(question, index);
          const type = questionType(question);
          const id = `field-${form.questionId}-${question.id}`;
          const value = answers[index] ?? "";
          const useCustom = customActive[index] === true;
          const message = errors[key] || fieldErrors[key];
          const options = question.options ?? [];
          const isChoice = ["radio", "select", "multiselect"].includes(type);
          const showGroup = question.group && !form.questions.slice(0, index).reverse().find(q => isQuestionVisible(q, values) && q.group === question.group);
          const common = { id, disabled, "aria-invalid": Boolean(message), "aria-describedby": [question.description && `${id}-description`, message && `${id}-error`].filter(Boolean).join(" ") || undefined };
          return <Fragment key={question.id}>
            {showGroup ? <h4 className="col-span-full border-t border-border pt-4 text-xs font-medium text-muted-foreground first:border-t-0 first:pt-0">{question.group}</h4> : null}
            <div data-field-key={key} className={cn("min-w-0 space-y-2", (question.width === "full" || (form.columns === 2 && !question.width && ["textarea", "radio", "multiselect", "task_list"].includes(type))) && "col-span-full")}>
              <label htmlFor={id} id={`${id}-label`} className="flex items-center gap-2 text-sm font-medium leading-5">
                <ChatIcon name={question.icon} className="size-4 shrink-0 text-muted-foreground" />
                <span>{question.question}{question.required === false ? <span className="ml-1.5 text-xs font-normal text-muted-foreground">(optional)</span> : null}</span>
              </label>
              {question.description ? <p id={`${id}-description`} className="text-xs leading-relaxed text-muted-foreground">{question.description}</p> : null}
              {type === "select" ? <div className="relative">
                <select {...common} value={useCustom ? "__metis_custom__" : value} onChange={event => {
                  const active = [...customActive]; active[index] = event.target.value === "__metis_custom__"; onCustomActiveChange(active);
                  if (!active[index]) update(index, event.target.value);
                }} className="h-11 w-full appearance-none rounded-lg border border-input bg-background pl-3 pr-9 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
                  <option value="">{question.placeholder || "Choose an option…"}</option>
                  {options.map((option, oi) => <option key={oi} value={String(optionValue(option))}>{option.label}</option>)}
                  {isChoice ? <option value="__metis_custom__">Custom…</option> : null}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-3.5 size-4 text-muted-foreground" aria-hidden="true" />
              </div> : null}
              {type === "radio" || type === "multiselect" ? <div id={id} role={type === "radio" ? "radiogroup" : "group"} aria-labelledby={`${id}-label`} aria-describedby={common["aria-describedby"]} className="space-y-1">
                {options.map((option, oi) => {
                  const val = optionValue(option);
                  const selected = !useCustom && (type === "multiselect" ? selections(value).includes(val) : value === String(val));
                  return <label key={oi} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-2 py-2 hover:bg-muted/50 has-disabled:cursor-default">
                    <input type={type === "multiselect" ? "checkbox" : "radio"} name={id} disabled={disabled} checked={selected} value={String(val)} onChange={() => {
                      const active = [...customActive]; active[index] = false; onCustomActiveChange(active);
                      if (type === "multiselect") {
                        const selectedValues = selections(value);
                        update(index, JSON.stringify(selected ? selectedValues.filter(v => v !== val) : [...selectedValues, val]));
                      } else update(index, String(val));
                    }} className="mt-0.5 size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" />
                    <ChatIcon name={option.icon} className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 text-sm leading-5"><span>{option.label}</span>{option.description ? <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{option.description}</span> : null}</span>
                  </label>;
                })}
                {isChoice ? <label className="flex min-h-11 cursor-pointer items-center gap-3 px-2 py-2">
                  <input type="radio" name={type === "radio" ? id : `${id}-custom`} checked={useCustom} disabled={disabled} onChange={() => { const active = [...customActive]; active[index] = true; onCustomActiveChange(active); }} className="size-4 accent-primary" />
                  <span className="text-sm">Custom…</span>
                </label> : null}
              </div> : null}
              {type === "toggle" ? <div className="flex min-h-11 items-center gap-3">
                <Switch {...common} checked={value === "true"} onCheckedChange={checked => update(index, String(checked))} />
                <span className="text-sm text-muted-foreground">{value === "true" ? "Yes" : "No"}</span>
              </div> : null}
              {type === "checkbox" ? <label className="flex min-h-11 cursor-pointer items-center gap-3">
                <input {...common} type="checkbox" checked={value === "true"} onChange={event => update(index, String(event.target.checked))} className="size-4 accent-primary" />
                <span className="text-sm text-muted-foreground">{value === "true" ? "Yes" : "No"}</span>
              </label> : null}
              {type === "slider" ? <div className="space-y-2">
                <div className="flex min-h-11 items-center gap-4">
                  <input {...common} type="range" min={question.min} max={question.max} step={question.step ?? 1} value={value || question.min || 0} onChange={event => update(index, event.target.value)} className="min-w-0 flex-1 accent-primary" />
                  <output htmlFor={id} className="min-w-12 text-right text-sm tabular-nums">{value || question.min || 0}{question.unit ? ` ${question.unit}` : ""}</output>
                </div>
                <div className="flex justify-between text-xs text-muted-foreground"><span>{question.min}</span><span>{question.max}</span></div>
              </div> : null}
              {type === "task_list" ? <TaskListInput {...common} language={form.language} value={value} onChange={next => update(index, next)} /> : null}
              {type === "textarea" ? <DictationTextarea {...common} dictationLabel={question.question} value={value} onValueChange={next => update(index, next)} maxLength={question.maxLength ?? 4000} placeholder={question.placeholder || "Type your answer…"} className="min-h-24 text-sm" /> : null}
              {["text", "number", "date", "time"].includes(type) ? <div className="flex items-center gap-2">
                <DictationInput {...common} dictationLabel={question.question} type={type === "text" ? "text" : type} value={value} onValueChange={next => update(index, next)} placeholder={question.placeholder} min={question.min} max={question.max} step={question.step ?? (type === "number" ? "any" : undefined)} maxLength={question.maxLength ?? 4000} className="min-h-11 text-sm" />
                {question.unit ? <span className="shrink-0 text-xs text-muted-foreground">{question.unit}</span> : null}
              </div> : null}
              {isChoice && useCustom ? <DictationInput dictationLabel={question.question} aria-label={`Custom answer: ${question.question}`} disabled={disabled} maxLength={question.maxLength ?? 4000} aria-invalid={Boolean(message)} aria-describedby={common["aria-describedby"]} value={type === "multiselect" ? String(selections(custom[index] ?? "")[0] ?? "") : custom[index] ?? ""} placeholder="Type your answer…" onValueChange={text => {
                const next = [...custom]; next[index] = type === "multiselect" ? JSON.stringify([text]) : text; onCustomChange(next);
              }} className="min-h-11" /> : null}
              {message ? <p id={`${id}-error`} role="alert" className="text-xs text-destructive">{message}</p> : null}
            </div>
          </Fragment>;
        })}
      </div>
      {canAttach && <div className="mt-5 space-y-2 border-t border-border pt-4 text-sm">
        <label className="block">
          <span className="mb-2 block font-medium">Attachments (optional)</span>
          <input type="file" multiple disabled={disabled || files.length >= MAX_ATTACHMENTS} className="block w-full text-xs"
            onChange={event => {
              const selected = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
              if (files.length + selected.length > MAX_ATTACHMENTS || selected.some(file => !file.size)) {
                setFileError(`Choose up to ${MAX_ATTACHMENTS} non-empty files.`);
                return;
              }
              setFileError("");
              const added = selected.map(file => ({ name: file.name, id: startUpload(file, {
                label: "Question attachment", question: { chatId: canAttach, questionId: form.questionId },
              }) }));
              setFiles(current => [...current, ...added]);
            }} />
        </label>
        {fileError && <p role="alert" className="text-xs text-destructive">{fileError}</p>}
        {files.length > 0 && <ul className="space-y-2">
          {files.map(({ id, name }) => {
            const task = tasks.find(task => task.id === id);
            const ready = !!getCompletedUploadResult(id);
            const failed = task?.status === "error";
            return <li key={id} className="flex min-w-0 flex-wrap items-center gap-x-3 text-xs">
              <span className="min-w-0 break-all">{name}</span>
              <span role="status" className="text-muted-foreground">{ready ? "Ready" : failed ? task.error : task?.status === "cancelled" ? "Cancelled" : "Uploading…"}</span>
              {failed && <button type="button" className="min-h-9 underline" disabled={disabled} onClick={() => retryUpload(id)}>Retry<span className="sr-only"> {name}</span></button>}
              <button type="button" className="min-h-9 underline" disabled={disabled} onClick={() => removeFile(id)}>Remove<span className="sr-only"> {name}</span></button>
            </li>;
          })}
        </ul>}
      </div>}
      {form.responseTemplate && previewReady ? <p className="mt-5 whitespace-pre-wrap border-t border-border pt-4 text-xs leading-relaxed text-muted-foreground" aria-label="Your response preview">{questionSummary(form, form.questions, values)}</p> : null}
    </QuestionFormFrame>
  );
}
