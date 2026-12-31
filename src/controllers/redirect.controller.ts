import { inject } from "inversify";
import { controller, httpGet, queryParam } from "inversify-express-utils";
import { RedirectResult } from "inversify-express-utils/lib/results";
import PaymentMapper from "app/mappers/payment/payment.mapper";
import DissolutionSessionMapper from "app/mappers/session/dissolutionSession.mapper";
import ApprovalService from "app/services/approval/approval.service";
import ApplicationStatus from "app/models/dto/applicationStatus.enum";
import DissolutionGetDirector from "app/models/dto/dissolutionGetDirector";
import DissolutionGetResponse from "app/models/dto/dissolutionGetResponse";
import PaymentStatus from "app/models/dto/paymentStatus.enum";
import Optional from "app/models/optional";
import DissolutionSession from "app/models/session/dissolutionSession.model";
import DissolutionApprovalModel from "app/models/form/dissolutionApproval.model";
import {
    CERTIFICATE_SIGNED_URI,
    ENDORSE_COMPANY_CLOSURE_CERTIFICATE_URI,
    NOT_SELECTED_SIGNATORY,
    PAYMENT_REVIEW_URI,
    REDIRECT_GATE_URI,
    SEARCH_COMPANY_URI,
    SELECT_DIRECTOR_URI,
    VIEW_FINAL_CONFIRMATION_URI,
    APPLICATION_IN_PROGRESS_URI,
} from "app/paths";
import DissolutionService from "app/services/dissolution/dissolution.service";
import SessionService from "app/services/session/session.service";
import JourneyBaseController from "app/controllers/JourneyBase.controller";
import JourneyPathService, { JourneyPathOptions } from "app/services/session/journeyPath.service";
import TYPES from "app/types";
import TransactionService from "app/services/transaction/transaction.service";
import { DESCRIPTION, REFERENCE } from "app/constants/app.const";
import DissolutionStatus from "app/models/dto/dissolutionStatus.enum";
import { off } from "process";

type SessionWithJourneyOptions = {
    session: DissolutionSession;
    options?: JourneyPathOptions;
};

type SessionRedirectOptions = {
    redirectUri: string;
} & SessionWithJourneyOptions;

@controller(REDIRECT_GATE_URI, TYPES.JourneyIdAuthMiddleware)
export class RedirectController extends JourneyBaseController {
    public constructor(
        @inject(SessionService) readonly sessionService: SessionService,
        @inject(DissolutionService) private readonly service: DissolutionService,
        @inject(DissolutionSessionMapper) private readonly mapper: DissolutionSessionMapper,
        @inject(PaymentMapper) private readonly paymentMapper: PaymentMapper,
        @inject(ApprovalService) private readonly approvalService: ApprovalService,
        @inject(JourneyPathService) readonly journeyPathService: JourneyPathService,
        @inject(TransactionService) private readonly transactionService: TransactionService,
        @inject(TYPES.FEATURE_FLAG_TRANSACTIONS_ENABLED) private readonly FEATURE_FLAG_TRANSACTIONS_ENABLED: boolean
    ) {
        super(journeyPathService);
    }

    @httpGet("")
    public async get(@queryParam("officerId") officerId?: string): Promise<RedirectResult> {
        const session: DissolutionSession = this.sessionService.getDissolutionSession(this.httpContext.request)!;
        const dissolution: Optional<DissolutionGetResponse> = await this.getDissolution(session);

        if (!dissolution) {
            return this.handleNewApplication(session);
        }

        const opts: SessionRedirectOptions = dissolution.transaction_id
            ? await this.handleTransactionModelDissolution(dissolution, session, officerId)
            : await this.handleDissolutionApplication(dissolution, session, officerId);

        return this.saveSessionAndRedirect(opts);
    }

    @httpGet("/payment-callback")
    public async getPaymentCallback(
        @queryParam("state") state: string,
        @queryParam("status") status: PaymentStatus,
        @queryParam("ref") reference: string
    ): Promise<RedirectResult> {
        const session: DissolutionSession = this.sessionService.getDissolutionSession(this.httpContext.request)!;

        if (session.paymentStateUUID !== state) {
            throw new Error("State value is invalid");
        }

        const redirectUri: string = this.getPaymentCallbackRedirectUri(status);

        if (redirectUri !== VIEW_FINAL_CONFIRMATION_URI) {
            return this.saveSessionAndRedirect({ session, redirectUri, options: {} });
        }

        const dissolution: Optional<DissolutionGetResponse> = await this.getDissolution(session);

        if (!dissolution) {
            throw new Error("Unable to retrieve the dissolution while handling the payment callback");
        }

        const { transaction_id: transactionId } = dissolution;

        if (transactionId) {
            session.transactionId = transactionId;
        } else {
            session.applicationReferenceNumber = reference;
        }

        session.confirmation = this.mapper.mapToDissolutionConfirmation(dissolution);

        const options: JourneyPathOptions = { transactionId };
        return this.saveSessionAndRedirect({ session, redirectUri, options });
    }

    private async handleNewApplication(dissolutionSession: DissolutionSession): Promise<RedirectResult> {
        if (this.FEATURE_FLAG_TRANSACTIONS_ENABLED) {
            const { options, session } = await this.createTransactionAndDraftDissolution(dissolutionSession);
            return this.saveSessionAndRedirect({ session, redirectUri: SELECT_DIRECTOR_URI, options });
        }
        return this.redirect(this.journeyPath(SELECT_DIRECTOR_URI, {}));
    }

    private async handleTransactionModelDissolution(
        dissolution: DissolutionGetResponse,
        session: DissolutionSession,
        officer_id?: string
    ): Promise<SessionRedirectOptions> {
        session.transactionId = dissolution.transaction_id;
        const options: JourneyPathOptions = { transactionId: dissolution.transaction_id };

        switch (dissolution.dissolution_status) {
            case DissolutionStatus.DRAFT:
                return { session, redirectUri: SELECT_DIRECTOR_URI, options };
            case DissolutionStatus.PENDING:
                return {
                    ...(await this.handlePendingApprovalRedirect(dissolution, session, officer_id)),
                    options,
                };
            case DissolutionStatus.SUBMITTED:
                return { ...(await this.handleSubmittedRedirect(dissolution, session)), options };
            default:
                throw new Error(`Unexpected dissolution status received ${dissolution.dissolution_status}`);
        }
    }

    private async handleSubmittedRedirect(
        dissolution: DissolutionGetResponse,
        session: DissolutionSession
    ): Promise<SessionRedirectOptions> {
        const userEmail: string = this.sessionService.getUserEmail(this.httpContext.request)!;

        if (this.isApplicant(dissolution, userEmail)) {
            const token: string = this.sessionService.getAccessToken(this.httpContext.request);
            const isPaid: boolean = await this.transactionService.isTransactionPaid(token, dissolution.transaction_id!);

            if (isPaid) {
                session.confirmation = this.mapper.mapToDissolutionConfirmation(dissolution);
                // needed for analytics
                session.paymentType = this.paymentMapper.mapToPaymentType(dissolution.payment_method);
                return { session, redirectUri: VIEW_FINAL_CONFIRMATION_URI };
            }
        }

        return this.handlePendingPaymentRedirect(dissolution, session);
    }

    private async handleDissolutionApplication(
        dissolution: DissolutionGetResponse,
        session: DissolutionSession,
        officerId?: string
    ): Promise<SessionRedirectOptions> {
        session.applicationReferenceNumber = dissolution.application_reference;

        switch (dissolution.application_status) {
            case ApplicationStatus.PAID:
                session.confirmation = this.mapper.mapToDissolutionConfirmation(dissolution);
                return { session, redirectUri: VIEW_FINAL_CONFIRMATION_URI };
            case ApplicationStatus.PENDING_PAYMENT:
                return this.handlePendingPaymentRedirect(dissolution, session);
            case ApplicationStatus.PENDING_APPROVAL:
                return await this.handlePendingApprovalRedirect(dissolution, session, officerId);
            default:
                throw new Error(`Unexpected application status received ${dissolution.application_status}`);
        }
    }

    private async getDissolution(session: DissolutionSession): Promise<Optional<DissolutionGetResponse>> {
        const token: string = this.sessionService.getAccessToken(this.httpContext.request);
        return this.service.getDissolution(token, session);
    }

    private handlePendingPaymentRedirect(
        dissolution: DissolutionGetResponse,
        session: DissolutionSession
    ): SessionRedirectOptions {
        const userEmail: string = this.sessionService.getUserEmail(this.httpContext.request)!;

        if (this.isApplicant(dissolution, userEmail)) {
            return { session, redirectUri: PAYMENT_REVIEW_URI };
        }

        if (this.getSignatoriesForUser(dissolution, userEmail).length > 0) {
            return { session, redirectUri: CERTIFICATE_SIGNED_URI };
        }

        return { session, redirectUri: NOT_SELECTED_SIGNATORY };
    }

    private async handlePendingApprovalRedirect(
        dissolution: DissolutionGetResponse,
        session: DissolutionSession,
        officerId?: string
    ): Promise<SessionRedirectOptions> {
        const userEmail: string = this.sessionService.getUserEmail(this.httpContext.request)!;
        const signatoriesForUser: DissolutionGetDirector[] = this.getSignatoriesForUser(dissolution, userEmail);
        const signatoryPendingApproval: Optional<DissolutionGetDirector> = signatoriesForUser.find(signatory =>
            officerId ? signatory.officer_id === officerId && !signatory.approved_at : !signatory.approved_at
        );

        if (signatoryPendingApproval) {
            session.approval = await this.setupDissolutionApproval(session, dissolution, signatoryPendingApproval);
            return { session, redirectUri: ENDORSE_COMPANY_CLOSURE_CERTIFICATE_URI };
        }

        if (this.isApplicant(dissolution, userEmail)) {
            return { session, redirectUri: APPLICATION_IN_PROGRESS_URI };
        }

        if (signatoriesForUser.length > 0) {
            return { session, redirectUri: CERTIFICATE_SIGNED_URI };
        }

        return { session, redirectUri: NOT_SELECTED_SIGNATORY };
    }

    private getSignatoriesForUser(dissolution: DissolutionGetResponse, userEmail: string): DissolutionGetDirector[] {
        return dissolution.directors.filter(director => director.email === userEmail);
    }

    private isApplicant(dissolution: DissolutionGetResponse, userEmail: string): boolean {
        return dissolution.created_by === userEmail;
    }

    private saveSessionAndRedirect({ session, redirectUri, options }: SessionRedirectOptions): RedirectResult {
        this.sessionService.setDissolutionSession(this.httpContext.request, session);
        return this.redirect(this.journeyPath(redirectUri, options));
    }

    private async setupDissolutionApproval(
        session: DissolutionSession,
        dissolution: DissolutionGetResponse,
        signatory: DissolutionGetDirector
    ): Promise<DissolutionApprovalModel> {
        const token: string = this.sessionService.getAccessToken(this.httpContext.request);
        return await this.approvalService.getApprovalModel(token, dissolution, signatory, session.directorsToSign);
    }

    private getPaymentCallbackRedirectUri(status: PaymentStatus): string {
        switch (status) {
            case PaymentStatus.PAID:
                return VIEW_FINAL_CONFIRMATION_URI;
            case PaymentStatus.CANCELLED:
                return SEARCH_COMPANY_URI;
            case PaymentStatus.FAILED:
                return PAYMENT_REVIEW_URI;
            default:
                throw new Error("Unexpected payment status received");
        }
    }

    private async createTransactionAndDraftDissolution(
        session: DissolutionSession
    ): Promise<SessionWithJourneyOptions> {
        const token: string = this.sessionService.getAccessToken(this.httpContext.request);

        const { id: transactionId } = await this.transactionService.createTransaction(
            token,
            session.companyNumber,
            DESCRIPTION,
            REFERENCE
        );

        if (!transactionId) {
            throw new Error("No transaction ID");
        }

        const options: JourneyPathOptions = { transactionId };
        const updatedSession: DissolutionSession = {
            ...session,
            transactionId,
        };

        await this.service.createDraftDissolution(token, updatedSession.companyNumber, transactionId);
        return { session: updatedSession, options };
    }
}
