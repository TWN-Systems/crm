import {
  OPEN_DEAL_STAGES,
  CLOSED_DEAL_STAGES,
  isClosedStage,
} from "../../packages/db/src/deal-stage.ts";
import { ActivityType } from "../../packages/db/src/generated/prisma/enums.ts";
export const stages = [...OPEN_DEAL_STAGES, ...CLOSED_DEAL_STAGES];
export const types = [
  ActivityType.NOTE,
  ActivityType.TASK,
  ActivityType.CALL,
  ActivityType.MEETING,
];
export const kinds = ["company", "contact", "deal", "activity"];
export const fields = {
  company: ["name", "domain", "industry", "website", "country", "email", "phone", "city", "description"],
  contact: ["firstName", "lastName", "email", "phone", "linkedinUrl", "twitterUrl", "githubUrl", "title", "companyId"],
  deal: [
    "name",
    "companyId",
    "contactId",
    "stage",
    "closedReason",
    "amount",
    "expectedCloseDate",
    "description",
  ],
  activity: ["name", "type", "relatedId", "due", "done", "description"],
};
export { isClosedStage };
