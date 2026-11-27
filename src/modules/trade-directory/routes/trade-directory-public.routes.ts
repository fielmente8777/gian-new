import type { Request, Response, RequestHandler } from "express";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import { OptOutQueryDto, type OptOutQuery } from "../dtos/trade-directory.dto.js";
import type { PartnerRepository } from "../repositories/partner.repository.js";
import type { OptOutLinks } from "../services/opt-out-links.js";

const page = (title: string, text: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>` +
  `<body style="font-family:system-ui,sans-serif;max-width:520px;margin:15vh auto;padding:0 20px;color:#1f2937">` +
  `<h1 style="font-size:22px">${title}</h1><p style="line-height:1.6">${text}</p></body></html>`;

/** The "stop emails" link in outreach emails: no login, opens from the partner's mail app. */
export class TradeDirectoryPublicRoutes extends BaseRoutes {
  constructor(partners: PartnerRepository, links: OptOutLinks | null, limit: RequestHandler) {
    super("/", { tag: "Trade Directory (public)" });

    const optOut = async (req: Request, res: Response) => {
      const { p, s } = req.validated?.query as OptOutQuery;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      if (!links || !links.verify(p, s)) {
        res.status(400).send(page("Link not valid", "This link is broken or too old. Reply to the email and ask to be removed."));
        return;
      }
      await partners.optOut(p, "email", new Date());
      res.status(200).send(page("You won't get these emails again", "You are removed from hotel offers sent through Eazotel. No further action is needed."));
    };

    this.get(
      "/trade-directory/opt-out",
      { summary: "A partner stops outreach emails (from every hotel)", query: OptOutQueryDto, envelope: false },
      limit,
      optOut,
    );
  }
}
