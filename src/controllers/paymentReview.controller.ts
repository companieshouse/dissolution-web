import { inject } from "inversify";
import { controller, httpGet, httpPost } from "inversify-express-utils";
import { RedirectResult } from "inversify-express-utils/lib/results";

import PaymentJourneyBaseController, { PaymentContext } from "app/controllers/PaymentJourneyBase.controller";
import PaymentSummary from "app/models/dto/paymentSummary";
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
        const { dissolution, isAlreadyPaid }: PaymentContext = await this.getPaymentContext();

        if (isAlreadyPaid) {
            return this.redirect(SEARCH_COMPANY_URI);
        }

        const { transaction_id, company_number, company_name, application_reference } = dissolution;
        const paymentSummary: PaymentSummary = transaction_id
            ? this.dissolutionService.getTransactionDissolutionPaymentSummary(company_number, company_name)
            : await this.dissolutionService.getDissolutionPaymentSummary(application_reference);

        const viewModel: ViewModel = { paymentSummary };

        return super.render("payment-review", viewModel);
    }

    @httpPost("")
    public async post(): Promise<RedirectResult> {
        const { isAlreadyPaid }: PaymentContext = await this.getPaymentContext();

        if (isAlreadyPaid) {
            return this.redirect(SEARCH_COMPANY_URI);
        }

        return this.redirect(this.journeyPath(HOW_DO_YOU_WANT_TO_PAY_URI));
    }
}
