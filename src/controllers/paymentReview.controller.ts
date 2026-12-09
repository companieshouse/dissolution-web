import { inject } from "inversify";
import { controller, httpGet, httpPost } from "inversify-express-utils";
import { RedirectResult } from "inversify-express-utils/lib/results";

import PaymentJourneyBaseController from "app/controllers/PaymentJourneyBase.controller";
import DissolutionGetResponse from "app/models/dto/dissolutionGetResponse";
import PaymentSummary from "app/models/dto/paymentSummary";
import DissolutionSession from "app/models/session/dissolutionSession.model";
import { HOW_DO_YOU_WANT_TO_PAY_URI, PAYMENT_REVIEW_URI, SEARCH_COMPANY_URI } from "app/paths";
import DissolutionService from "app/services/dissolution/dissolution.service";
import PaymentJourneyService from "app/services/payment/paymentJourney.service";
import JourneyPathService from "app/services/session/journeyPath.service";
import SessionService from "app/services/session/session.service";
import TYPES from "app/types";

interface ViewModel {
    paymentSummary: PaymentSummary;
}

@controller(PAYMENT_REVIEW_URI, TYPES.JourneyIdAuthMiddleware)
export class PaymentReviewController extends PaymentJourneyBaseController {
    public constructor(
        @inject(SessionService) sessionService: SessionService,
        @inject(DissolutionService) dissolutionService: DissolutionService,
        @inject(PaymentJourneyService) paymentJourneyService: PaymentJourneyService,
        @inject(TYPES.CHS_URL) CHS_URL: string,
        @inject(JourneyPathService) journeyPathService: JourneyPathService
    ) {
        super(sessionService, dissolutionService, paymentJourneyService, CHS_URL, journeyPathService);
    }

    @httpGet("")
    public async get(): Promise<RedirectResult | string> {
        const dissolution: DissolutionGetResponse = await this.getDissolution();

        if (await this.isAlreadyPaid(dissolution)) {
            return this.redirect(SEARCH_COMPANY_URI);
        }

        const paymentSummary: PaymentSummary = await this.paymentJourneyService.getPaymentSummary(dissolution);

        const viewModel: ViewModel = { paymentSummary };

        return super.render("payment-review", viewModel);
    }

    @httpPost("")
    public async post(): Promise<RedirectResult> {
        const dissolutionSession: DissolutionSession = this.getDissolutionSession();
        const dissolution: DissolutionGetResponse = await this.getDissolution();

        if (await this.isAlreadyPaid(dissolution)) {
            return this.redirect(SEARCH_COMPANY_URI);
        }

        if (dissolution.transaction_id) {
            return this.redirect(await this.startCardPayment(dissolution, dissolutionSession));
        }

        return this.redirect(this.journeyPath(HOW_DO_YOU_WANT_TO_PAY_URI));
    }
}
