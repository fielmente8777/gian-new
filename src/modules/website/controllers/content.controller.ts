import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { ItemBody, ItemParams, OrderBody, PoliciesBody, ProfileBody } from "../dtos/content.dto.js";
import type { ListSection } from "../services/content-sections.js";
import type { ContentService } from "../services/content.service.js";

/** /api/v1/website/content/*, /website/policies, /website/profile. HTTP only. */
export class ContentController extends BaseController {
  constructor(private readonly content: ContentService) {
    super();
  }

  async list(req: Request, res: Response): Promise<void> {
    const { hid } = req.validated?.query as { hid: string };
    const { section } = req.validated?.params as { section: ListSection };
    this.ok(res, await this.content.list(AuthContext.of(req), hid, section));
  }

  async add(req: Request, res: Response): Promise<void> {
    const { section } = req.validated?.params as { section: ListSection };
    const { hid, item } = req.body as ItemBody;
    this.created(res, await this.content.add(AuthContext.of(req), hid, section, item));
  }

  async update(req: Request, res: Response): Promise<void> {
    const { section, key } = req.validated?.params as ItemParams;
    const { hid, item } = req.body as ItemBody;
    this.ok(res, await this.content.update(AuthContext.of(req), hid, section, key, item));
  }

  async remove(req: Request, res: Response): Promise<void> {
    const { section, key } = req.validated?.params as ItemParams;
    const { hid } = req.validated?.query as { hid: string };
    this.ok(res, await this.content.remove(AuthContext.of(req), hid, section, key));
  }

  async reorder(req: Request, res: Response): Promise<void> {
    const { section } = req.validated?.params as { section: ListSection };
    const { hid, keys } = req.body as OrderBody;
    this.ok(res, await this.content.reorder(AuthContext.of(req), hid, section, keys));
  }

  async policies(req: Request, res: Response): Promise<void> {
    const { hid } = req.validated?.query as { hid: string };
    this.ok(res, await this.content.policies(AuthContext.of(req), hid));
  }

  async updatePolicies(req: Request, res: Response): Promise<void> {
    const { hid, ...patch } = req.body as PoliciesBody;
    this.ok(res, await this.content.updatePolicies(AuthContext.of(req), hid, patch));
  }

  async profile(req: Request, res: Response): Promise<void> {
    const { hid } = req.validated?.query as { hid: string };
    this.ok(res, await this.content.profile(AuthContext.of(req), hid));
  }

  async updateProfile(req: Request, res: Response): Promise<void> {
    const { hid, ...patch } = req.body as ProfileBody;
    this.ok(res, await this.content.updateProfile(AuthContext.of(req), hid, patch));
  }
}
