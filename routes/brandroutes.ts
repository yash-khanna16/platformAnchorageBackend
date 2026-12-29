import { Request, Response, Router } from "express";
import { readBrand, readLogo } from "../service/brand";

const router = Router();
const answer = (work: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) =>
  work(req, res).catch((error) => {
    console.error(`${req.method} ${req.baseUrl}${req.path} failed:`, error);
    res.status(500).send({ message: "Something went wrong, please try again!" });
  });

router.get("/", answer(async (_req, res) => res.send(await readBrand())));

router.get("/logo/:file", answer(async (req, res) => {
  const found = await readLogo(req.params.file);
  if (!found) return res.status(404).send({ message: "There is no such logo." });
  res.set({ "Content-Type": found.type, "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" }).send(found.logo);
}));

export default router;
