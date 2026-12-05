import asyncHandler from "../utils/asyncHandler";
import * as books from "../services/books.service";
import * as handouts from "../services/handouts.service";

export const list = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { books: await books.listBooks(req.auth!, req.query) } });
});
export const get = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { book: await books.getBook(req.auth!, req.params.id) } });
});
export const create = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: { book: await books.createBook(req.body) } });
});
export const update = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { book: await books.updateBook(req.params.id, req.body) } });
});
export const remove = asyncHandler(async (req, res) => {
  await books.deleteBook(req.params.id);
  res.json({ success: true });
});

// 이 반 학생들이 받는 일반 교재(진도 입력의 빠른 선택용)
export const classBooks = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { books: await handouts.listClassBooks(req.auth!, req.params.id) } });
});

// 일반 교재 배부(학생 개인별)
export const regular = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await handouts.listRegular(req.auth!) });
});
export const addRegular = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await handouts.assignRegular(req.auth!, req.body) });
});
export const setRegularDone = asyncHandler(async (req, res) => {
  await handouts.setRegularDone(req.auth!, req.body);
  res.json({ success: true });
});
export const removeRegular = asyncHandler(async (req, res) => {
  await handouts.removeRegular(req.auth!, req.query);
  res.json({ success: true });
});

// 내신 명단
export const exam = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await handouts.listExam(req.auth!, req.query) });
});
export const examStatus = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await handouts.examStatus(req.auth!, req.query) });
});
export const addExam = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: { item: await handouts.addExamBook(req.auth!, req.body) } });
});
export const setExamDone = asyncHandler(async (req, res) => {
  await handouts.setExamDone(req.auth!, req.body);
  res.json({ success: true });
});
export const removeExam = asyncHandler(async (req, res) => {
  await handouts.removeExamBook(req.auth!, req.query);
  res.json({ success: true });
});
export const studentMaterials = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await handouts.studentMaterials(req.auth!, req.params.id) });
});
