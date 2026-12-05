import express, { type Express } from "express";
import cors from "cors";
import studentsRouter from "./routes/students.routes";
import classesRouter from "./routes/classes.routes";
import examsRouter from "./routes/exams.routes";
import snapshotsRouter from "./routes/snapshots.routes";
import booksRouter from "./routes/books.routes";
import progressRouter from "./routes/progress.routes";
import paymentsRouter from "./routes/payments.routes";
import academyRouter from "./routes/academy.routes";
import timetableRouter from "./routes/timetable.routes";
import handoutsRouter from "./routes/handouts.routes";
import teachersRouter from "./routes/teachers.routes";
import usersRouter from "./routes/users.routes";
import createAuthRouter from "./routes/auth.routes";
import notFound from "./middleware/notFound.middleware";
import errorHandler from "./middleware/error.middleware";

export default function createApp(): Express {
  const app = express();
  const origins = (
    process.env.CLIENT_URL ?? "http://localhost:5173,http://127.0.0.1:5173"
  )
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  app.use(
    cors({
      origin: origins.includes("*") ? true : origins,
      allowedHeaders: ["Content-Type", "Authorization"],
      credentials: false,
    }),
  );
  app.use(express.json({ limit: "100kb" }));
  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });
  app.use("/api/auth", createAuthRouter());
  app.use("/api/users", usersRouter);
  app.use("/api/students", studentsRouter);
  app.use("/api/classes", classesRouter);
  app.use("/api/teachers", teachersRouter);
  app.use("/api/exams", examsRouter);
  app.use("/api/books", booksRouter);
  app.use("/api/handouts", handoutsRouter);
  app.use("/api/timetable", timetableRouter);
  app.use("/api/progress", progressRouter);
  app.use("/api/payments", paymentsRouter);
  app.use("/api/academy", academyRouter);
  app.use("/api/snapshots", snapshotsRouter);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
