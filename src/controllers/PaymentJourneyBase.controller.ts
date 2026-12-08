import { RedirectResult } from "inversify-express-utils/lib/results";
import { v4 as uuidv4 } from "uuid";

import JourneyBaseController from "app/controllers/JourneyBase.controller";
import DissolutionGetResponse from "app/models/dto/dissolutionGetResponse";
import PaymentType from "app/models/dto/paymentType.enum";
import Optional from "app/models/optional";
import DissolutionSession from "app/models/session/dissolutionSession.model";
import { PAYMENT_CALLBACK_URI, REDIRECT_GATE_URI, SEARCH_COMPANY_URI } from "app/paths";
import DissolutionService from "app/services/dissolution/dissolution.service";
import PaymentJourneyService from "app/services/payment/paymentJourney.service";
import JourneyPathService from "app/services/session/journeyPath.service";
import SessionService from "app/services/session/session.service";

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

    protected getDissolutionSession(): DissolutionSession {
        return this.sessionService.getDissolutionSession(this.httpContext.request)!;
    }

    protected async getDissolution(): Promise<DissolutionGetResponse> {
        const dissolution: Optional<DissolutionGetResponse> = await this.dissolutionService.getDissolution(
            this.getToken(),
            this.getDissolutionSession()
        );

        if (!dissolution) {
            throw new Error("Unable to retrieve the dissolution before proceeding to payment");
        }

        return dissolution;
    }

    /**
     * Returns where to redirect the user if the dissolution has already been paid for, otherwise undefined.
     */
    protected async getAlreadyPaidRedirect(dissolution: DissolutionGetResponse): Promise<Optional<RedirectResult>> {
        // The redirect gate takes the user to the confirmation screen once the transaction is paid
        if (await this.paymentJourneyService.completeUnclosedAccountPayment(this.getToken(), dissolution)) {
            return this.redirect(this.journeyPath(REDIRECT_GATE_URI));
        }

        if (await this.paymentJourneyService.isAlreadyPaid(this.getToken(), dissolution)) {
            return this.redirect(SEARCH_COMPANY_URI);
        }

        return undefined;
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
            this.getToken(),
            dissolution,
            paymentStateUUID,
            `${this.CHS_URL}${this.journeyPath(PAYMENT_CALLBACK_URI)}`
        );

        if (!paymentURL) {
            this.sessionService.setDissolutionSession(this.httpContext.request, dissolutionSession);
            return this.journeyPath(REDIRECT_GATE_URI);
        }

        this.sessionService.setDissolutionSession(this.httpContext.request, {
            ...dissolutionSession,
            paymentStateUUID,
            paymentType: PaymentType.CREDIT_DEBIT_CARD,
        });

        return paymentURL;
    }

    protected getToken(): string {
        return this.sessionService.getAccessToken(this.httpContext.request);
    }
}
