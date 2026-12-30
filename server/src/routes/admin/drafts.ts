import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../db/prisma.js";
import { asyncHandler } from "../../http/helpers.js";
import { approveDraft, rejectDraft, saveDraftText, enhanceDraft, undoEnhance, requestMoreDetails } from "../../responses/approvalService.js";
import { slaStatus } from "../../sla/deadline.js";
import { promoteDraft } from "../../responses/approvedAnswerService.js";
import { notFound } from "../../lib/errors.js";

export const draftsRouter = Router();

// Pending approval queue (the core admin workflow).
draftsRouter.get(
  "/queue",
  asyncHandler(async (req, res) => {
    const status = (req.query.status as string) || "PENDING_APPROVAL";
    const drafts = await prisma.responseDraft.findMany({
      where: { status: status as never },
      orderBy: { createdAt: "asc" },
      include: {
        doubt: { include: { student: { select: { id: true, name: true, email: true } } } },
        questionMessage: { include: { attachments: { select: { id: true, mimeType: true, status: true } } } },
        _count: { select: { citations: true } },
      },
    });
    const now = new Date();
    const withSla = drafts.map((d) => ({
      ...d,
      sla: {
        submittedAt: d.doubt.createdAt,
        responseDeadlineAt: d.doubt.responseDeadlineAt,
        deliveredAt: d.doubt.deliveredAt,
        remainingMs: d.doubt.responseDeadlineAt ? d.doubt.responseDeadlineAt.getTime() - now.getTime() : null,
        status: slaStatus({ deliveredAt: d.doubt.deliveredAt, responseDeadlineAt: d.doubt.responseDeadlineAt }, now),
      },
    }));
    res.json({ drafts: withSla });
  }),
);

draftsRouter.get(
  "/drafts/:id",
  asyncHandler(async (req, res) => {
    const draft = await prisma.responseDraft.findUnique({
      where: { id: String(req.params.id) },
      include: {
        doubt: {
          include: {
            student: { select: { id: true, name: true, email: true } },
            messages: { orderBy: { createdAt: "asc" }, include: { attachments: { select: { id: true, mimeType: true, originalName: true, status: true, ocrText: true } } } },
          },
        },
        questionMessage: { include: { attachments: true } },
        citations: true,
      },
    });
    if (!draft) throw notFound("Draft not found");
    res.json({ draft });
  }),
);

draftsRouter.post(
  "/drafts/:id/approve",
  asyncHandler(async (req, res) => {
    const { editedText } = z.object({ editedText: z.string().max(8000).optional() }).parse(req.body ?? {});
    await approveDraft(String(req.params.id), req.user!.id, editedText);
    res.json({ ok: true });
  }),
);

draftsRouter.post(
  "/drafts/:id/reject",
  asyncHandler(async (req, res) => {
    const { reason } = z.object({ reason: z.string().max(500).optional() }).parse(req.body ?? {});
    await rejectDraft(String(req.params.id), req.user!.id, reason);
    res.json({ ok: true });
  }),
);

// Save the admin's working answer (does not send).
draftsRouter.post(
  "/drafts/:id/save",
  asyncHandler(async (req, res) => {
    const { editedText } = z.object({ editedText: z.string().max(8000) }).parse(req.body ?? {});
    await saveDraftText(String(req.params.id), req.user!.id, editedText);
    res.json({ ok: true });
  }),
);

// Improve the admin's typed answer with AI (returns enhanced text; does not save/send).
draftsRouter.post(
  "/drafts/:id/enhance",
  asyncHandler(async (req, res) => {
    const { text } = z.object({ text: z.string().max(8000) }).parse(req.body ?? {});
    const enhanced = await enhanceDraft(String(req.params.id), req.user!.id, text);
    res.json({ enhanced });
  }),
);

// Undo the last AI enhancement, restoring the exact pre-enhancement text.
draftsRouter.post(
  "/drafts/:id/undo-enhance",
  asyncHandler(async (req, res) => {
    const editedText = await undoEnhance(String(req.params.id), req.user!.id);
    res.json({ editedText });
  }),
);

// Send a request for more details to the student (instead of answering).
draftsRouter.post(
  "/drafts/:id/request-details",
  asyncHandler(async (req, res) => {
    const { message } = z.object({ message: z.string().min(1).max(8000) }).parse(req.body);
    await requestMoreDetails(String(req.params.id), req.user!.id, message);
    res.json({ ok: true });
  }),
);

// Promote a sent/approved answer into Approved Answer Memory.
draftsRouter.post(
  "/drafts/:id/promote",
  asyncHandler(async (req, res) => {
    const row = await promoteDraft(String(req.params.id), req.user!.id);
    res.status(201).json({ approvedAnswer: { id: row.id } });
  }),
);
