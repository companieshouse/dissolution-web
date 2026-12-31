import { DateOfBirth } from "@companieshouse/api-sdk-node/dist/services/confirmation-statement";
import DissolutionSession from "app/models/session/dissolutionSession.model";

export interface ViewApplicationStatus {
    dissolutionSession: DissolutionSession;
    showChangeColumn: boolean;
    signatories: ViewApplicationStatusSignatory[];
}

export interface ViewApplicationStatusSignatory {
    id: string;
    name: string;
    email: string;
    hasApproved: boolean;
    canChange: boolean;
    canSign?: boolean;
    isReminded: boolean;
    dateOfBirth?: DateOfBirth;
}
