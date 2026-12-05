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

// 반별 일반 교재와 배부 체크
export const classBooks = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { books: await handouts.listClassBooks(req.auth!, req.params.id) } });
});
export const addClassBook = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: { books: await handouts.addClassBook(req.auth!, req.params.id, req.body) } });
});
export const removeClassBook = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { books: await handouts.removeClassBook(req.auth!, req.params.id, req.params.bookId) } });
});
export const classHandouts = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await handouts.classHandouts(req.auth!, req.params.id) });
});
export const setClassHandout = asyncHandler(async (req, res) => {
  await handouts.setClassHandout(req.auth!, req.params.id, req.body);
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
