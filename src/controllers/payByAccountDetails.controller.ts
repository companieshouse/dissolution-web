import { StatusCodes } from "http-status-codes";
import { inject } from "inversify";
import { controller, httpGet, httpPost, requestBody } from "inversify-express-utils";
import { RedirectResult } from "inversify-express-utils/lib/results";

import PaymentJourneyBaseController from "app/controllers/PaymentJourneyBase.controller";
import DissolutionSessionMapper from "app/mappers/session/dissolutionSession.mapper";
import DissolutionGetResponse from "app/models/dto/dissolutionGetResponse";
import PaymentType from "app/models/dto/paymentType.enum";
import PayByAccountDetailsFormModel from "app/models/form/payByAccountDetails.model";
import Optional from "app/models/optional";
import DissolutionSession from "app/models/session/dissolutionSession.model";
import ValidationErrors from "app/models/view/validationErrors.model";
import { PAY_BY_ACCOUNT_DETAILS_URI, VIEW_FINAL_CONFIRMATION_URI } from "app/paths";
import payByAccountDetailsSchema from "app/schemas/payByAccountDetails.schema";
import DissolutionService from "app/services/dissolution/dissolution.service";
import PayByAccountService from "app/services/payment/payByAccount.service";
import PaymentJourneyService from "app/services/payment/paymentJourney.service";
import JourneyPathService from "app/services/session/journeyPath.service";
import SessionService from "app/services/session/session.service";
import TYPES from "app/types";
import FormValidator from "app/utils/formValidator.util";

interface ViewModel {
    data?: PayByAccountDetailsFormModel;
    errors?: ValidationErrors;
}

@controller(PAY_BY_ACCOUNT_DETAILS_URI, TYPES.JourneyIdAuthMiddleware)
export class PayByAccountDetailsController extends PaymentJourneyBaseController {
    private readonly ERROR_INCORRECT_CREDENTIALS: string =
        "Your Presenter ID or Presenter authentication code is incorrect";

    public constructor(
        @inject(FormValidator) private readonly validator: FormValidator,
        @inject(DissolutionSessionMapper) private readonly mapper: DissolutionSessionMapper,
        @inject(PayByAccountService) private readonly payByAccountService: PayByAccountService,
        @inject(SessionService) sessionService: SessionService,
        @inject(DissolutionService) dissolutionService: DissolutionService,
        @inject(PaymentJourneyService) paymentJourneyService: PaymentJourneyService,
        @inject(TYPES.CHS_URL) CHS_URL: string,
        @inject(JourneyPathService) journeyPathService: JourneyPathService
    ) {
        super(sessionService, dissolutionService, paymentJourneyService, CHS_URL, journeyPathService);
    }

    @httpGet("")
    public async get(): Promise<string | RedirectResult> {
        const dissolution: DissolutionGetResponse = await this.getDissolution();

        const alreadyPaidRedirect: Optional<RedirectResult> = await this.getAlreadyPaidRedirect(dissolution);
        if (alreadyPaidRedirect) {
            return alreadyPaidRedirect;
        }

        return this.renderView();
    }

    @httpGet("/change-payment-type")
    public async changePaymentType(): Promise<RedirectResult> {
        const dissolutionSession: DissolutionSession = this.getDissolutionSession();
        const dissolution: DissolutionGetResponse = await this.getDissolution();

        const alreadyPaidRedirect: Optional<RedirectResult> = await this.getAlreadyPaidRedirect(dissolution);
        if (alreadyPaidRedirect) {
            return alreadyPaidRedirect;
        }

        return this.redirect(await this.startCardPayment(dissolution, dissolutionSession));
    }

    @httpPost("")
    public async post(@requestBody() form: PayByAccountDetailsFormModel): Promise<string | RedirectResult> {
        const dissolutionSession: DissolutionSession = this.getDissolutionSession();
        const dissolution: DissolutionGetResponse = await this.getDissolution();

        const alreadyPaidRedirect: Optional<RedirectResult> = await this.getAlreadyPaidRedirect(dissolution);
        if (alreadyPaidRedirect) {
            return alreadyPaidRedirect;
        }

        const errors: Optional<ValidationErrors> = this.validator.validate(form, payByAccountDetailsSchema);
        if (errors) {
            return this.renderView(form, errors);
        }

        const accountNumber: Optional<string> = await this.payByAccountService.getAccountNumber(form);
        if (!accountNumber) {
            return this.renderView(form, { presenterAuthCode: this.ERROR_INCORRECT_CREDENTIALS });
        }

        await this.paymentJourneyService.payByAccount(this.getToken(), dissolution, dissolutionSession, accountNumber);

        const paidDissolution: DissolutionGetResponse = await this.getDissolution();
        const transactionId: Optional<string> = paidDissolution.transaction_id;

        this.sessionService.setDissolutionSession(this.httpContext.request, {
            ...dissolutionSession,
            transactionId,
            paymentType: PaymentType.ACCOUNT,
            confirmation: this.mapper.mapToDissolutionConfirmation(paidDissolution),
        });

        return this.redirect(this.journeyPath(VIEW_FINAL_CONFIRMATION_URI, { transactionId }));
    }

    private async renderView(data?: PayByAccountDetailsFormModel, errors?: ValidationErrors): Promise<string> {
        const viewModel: ViewModel = { data, errors };

        return super.render("pay-by-account-details", viewModel, errors ? StatusCodes.BAD_REQUEST : StatusCodes.OK);
    }
}
