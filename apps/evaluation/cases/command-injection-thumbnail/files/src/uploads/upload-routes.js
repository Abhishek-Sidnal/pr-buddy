import { Router } from "express";
import multer from "multer";
import { createThumbnail } from "./thumbnail.js";

const UPLOAD_FOLDER = "/srv/uploads";
const storage = multer.diskStorage({
  destination: UPLOAD_FOLDER,
  filename: (_request, file, done) => done(null, file.originalname),
});
const upload = multer({ storage });

export const uploadRoutes = Router();

uploadRoutes.post("/uploads", upload.single("image"), async (request, response) => {
  const thumbnail = await createThumbnail(UPLOAD_FOLDER, {
    originalName: request.file.originalname,
  });
  response.status(201).json({ thumbnail });
});
