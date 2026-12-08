import { v4 as uuidv4 } from "uuid";

import JourneyBaseController from "app/controllers/JourneyBase.controller";
import DissolutionGetResponse from "app/models/dto/dissolutionGetResponse";
import PaymentType from "app/models/dto/paymentType.enum";
import Optional from "app/models/optional";
import DissolutionSession from "app/models/session/dissolutionSession.model";
import { PAYMENT_CALLBACK_URI, REDIRECT_GATE_URI } from "app/paths";
import DissolutionService from "app/services/dissolution/dissolution.service";
import PaymentJourneyService from "app/services/payment/paymentJourney.service";
import JourneyPathService from "app/services/session/journeyPath.service";
import SessionService from "app/services/session/session.service";

export interface PaymentContext {
    dissolutionSession: DissolutionSession;
    dissolution: DissolutionGetResponse;
    isAlreadyPaid: boolean;
}

/**
 * Shared behaviour for the payment screens, which work for both legacy and transaction model dissolutions.
 */
export default abstract class PaymentJourneyBaseController extends JourneyBaseController {
    protected constructor(
        protected readonly sessionService: SessionService,
        protected readonly dissolutionService: DissolutionService,
        protected readonly paymentJourneyService: PaymentJourneyService,
        private readonly CHS_URL: string,
        journeyPathService: JourneyPathService
    ) {
        super(journeyPathService);
    }

    protected async getPaymentContext(): Promise<PaymentContext> {
        const dissolutionSession: DissolutionSession = this.getDissolutionSession();
        const dissolution: DissolutionGetResponse = await this.getDissolution(dissolutionSession);
        const isAlreadyPaid: boolean = await this.paymentJourneyService.isAlreadyPaid(
            this.httpContext.request,
            dissolution
        );

        return { dissolutionSession, dissolution, isAlreadyPaid };
    }

    protected getDissolutionSession(): DissolutionSession {
        return this.sessionService.getDissolutionSession(this.httpContext.request)!;
    }

    protected async getDissolution(dissolutionSession: DissolutionSession): Promise<DissolutionGetResponse> {
        const token: string = this.sessionService.getAccessToken(this.httpContext.request);
        const dissolution: Optional<DissolutionGetResponse> = await this.dissolutionService.getDissolution(
            token,
            dissolutionSession
        );

        if (!dissolution) {
            throw new Error("Unable to retrieve the dissolution before proceeding to payment");
        }

        return dissolution;
    }

    /**
     * Starts a card payment, saving the payment state to the session so the payment callback can be verified,
     * and returns where to redirect the user. If no payment is required the session is left untouched.
     */
    protected async startCardPayment(
        dissolution: DissolutionGetResponse,
        dissolutionSession: DissolutionSession
    ): Promise<string> {
        const paymentStateUUID: string = uuidv4();

        const paymentURL: Optional<string> = await this.paymentJourneyService.startCardPayment(
            this.httpContext.request,
            dissolution,
            paymentStateUUID,
            `${this.CHS_URL}${this.journeyPath(PAYMENT_CALLBACK_URI)}`
        );

        if (!paymentURL) {
            return this.journeyPath(REDIRECT_GATE_URI);
        }

        this.saveSession({ ...dissolutionSession, paymentStateUUID, paymentType: PaymentType.CREDIT_DEBIT_CARD });

        return paymentURL;
    }

    protected saveSession(dissolutionSession: DissolutionSession): void {
        this.sessionService.setDissolutionSession(this.httpContext.request, dissolutionSession);
    }
}
