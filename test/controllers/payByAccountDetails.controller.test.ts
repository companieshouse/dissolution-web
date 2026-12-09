import "reflect-metadata";

import { assert } from "chai";
import { Application, Request } from "express";
import { StatusCodes } from "http-status-codes";
import request from "supertest";
import { anything, capture, deepEqual, instance, mock, verify, when } from "ts-mockito";
import { generateDissolutionGetResponse } from "../fixtures/dissolutionApi.fixtures";
import { generateValidationError } from "../fixtures/error.fixtures";
import { generatePayByAccountDetailsForm } from "../fixtures/payment.fixtures";
import { generateDissolutionSession, TOKEN } from "../fixtures/session.fixtures";
import { createApp } from "./helpers/application.factory";
import HtmlAssertHelper from "./helpers/htmlAssert.helper";

import "app/controllers/payByAccountDetails.controller";
import ApplicationStatus from "app/models/dto/applicationStatus.enum";
import DissolutionSessionMapper from "app/mappers/session/dissolutionSession.mapper";
import DissolutionGetResponse from "app/models/dto/dissolutionGetResponse";
import PayByAccountDetailsFormModel from "app/models/form/payByAccountDetails.model";
import DissolutionSession from "app/models/session/dissolutionSession.model";
import DissolutionConfirmation from "app/models/session/dissolutionConfirmation.model";
import ValidationErrors from "app/models/view/validationErrors.model";
import {
    PAY_BY_ACCOUNT_CHANGE_PAYMENT_TYPE_URI,
    PAY_BY_ACCOUNT_DETAILS_URI,
    REDIRECT_GATE_URI,
    SEARCH_COMPANY_URI,
    VIEW_FINAL_CONFIRMATION_URI,
} from "app/paths";
import payByAccountDetailsSchema from "app/schemas/payByAccountDetails.schema";
import DissolutionService from "app/services/dissolution/dissolution.service";
import PayByAccountService from "app/services/payment/payByAccount.service";
import SessionService from "app/services/session/session.service";
import TYPES from "app/types";
import FormValidator from "app/utils/formValidator.util";
import { generateDissolutionConfirmation } from "test/fixtures/session.fixtures";
import mockCsrfMiddleware from "test/__mocks__/csrfProtectionMiddleware.mock";
import PaymentService from "app/services/payment/payment.service";
import { ArgCaptor2 } from "ts-mockito/lib/capture/ArgCaptor";
import PaymentMethod from "app/models/dto/paymentMethod.enum";
import PaymentType from "app/models/dto/paymentType.enum";
import JourneyPathService from "app/services/session/journeyPath.service";
import TransactionService from "app/services/transaction/transaction.service";
import { getSavedSession } from "test/controllers/helpers/session.helper";

mockCsrfMiddleware.restore();

describe("PayByAccountDetailsController", () => {
    const COMPANY_NUMBER = "ABC123";

    let sessionService: SessionService;
    let dissolutionService: DissolutionService;
    let validator: FormValidator;
    let payByAccountService: PayByAccountService;
    let paymentService: PaymentService;
    let transactionService: TransactionService;
    let mapper: DissolutionSessionMapper;
    let dissolutionSession: DissolutionSession = generateDissolutionSession();

    function initApp(): Application {
        return createApp(container => {
            container.rebind(SessionService).toConstantValue(instance(sessionService));
            container.rebind(DissolutionService).toConstantValue(instance(dissolutionService));
            container.rebind(FormValidator).toConstantValue(instance(validator));
            container.rebind(PayByAccountService).toConstantValue(instance(payByAccountService));
            container.rebind(DissolutionSessionMapper).toConstantValue(instance(mapper));
            container.rebind(PaymentService).toConstantValue(instance(paymentService));
            container.rebind(TransactionService).toConstantValue(instance(transactionService));
            container.rebind(TYPES.FEATURE_FLAG_TRANSACTIONS_ENABLED).toConstantValue(true);
            container.rebind(JourneyPathService).toConstantValue({
                journeyPath: (_req: any, pathTemplate: string) => pathTemplate,
            } as any);
        });
    }

    beforeEach(() => {
        sessionService = mock(SessionService);
        dissolutionService = mock(DissolutionService);
        validator = mock(FormValidator);
        payByAccountService = mock(PayByAccountService);
        paymentService = mock(PaymentService);
        transactionService = mock(TransactionService);
        mapper = mock(DissolutionSessionMapper);
        dissolutionSession = generateDissolutionSession();
        when(sessionService.getDissolutionSession(anything())).thenReturn(dissolutionSession);
    });

    describe("GET request", () => {
        let dissolutionSession: DissolutionSession;
        let dissolutionGetResponse: DissolutionGetResponse;

        beforeEach(() => {
            dissolutionSession = generateDissolutionSession(COMPANY_NUMBER);
            dissolutionGetResponse = generateDissolutionGetResponse();

            when(sessionService.getAccessToken(anything())).thenReturn(TOKEN);
            when(sessionService.getDissolutionSession(anything())).thenReturn(dissolutionSession);
            when(dissolutionService.getDissolution(TOKEN, dissolutionSession)).thenResolve(dissolutionGetResponse);
        });

        it("should redirect to the search company page if the application has been paid for", async () => {
            dissolutionGetResponse.application_status = ApplicationStatus.PAID;

            const app: Application = initApp();

            await request(app)
                .get(PAY_BY_ACCOUNT_DETAILS_URI)
                .expect(StatusCodes.MOVED_TEMPORARILY)
                .expect("Location", SEARCH_COMPANY_URI);
        });

        it("should render the pay by account details page", async () => {
            const app: Application = createApp(container => {
                container.rebind(SessionService).toConstantValue(instance(sessionService));
                container.rebind(DissolutionService).toConstantValue(instance(dissolutionService));
                container.rebind(FormValidator).toConstantValue(instance(validator));
                container.rebind(PayByAccountService).toConstantValue(instance(payByAccountService));
            });

            const res = await request(app).get(PAY_BY_ACCOUNT_DETAILS_URI).expect(StatusCodes.OK);

            const htmlAssertHelper: HtmlAssertHelper = new HtmlAssertHelper(res.text);

            assert.isTrue(htmlAssertHelper.hasText("h1", "Enter your details to pay by account"));
        });

        it("should redirect to pay by card", async () => {
            const app: Application = initApp();
            const REDIRECT_CARD_URL = "http://card-payment-ui-url";
            when(paymentService.generatePaymentURL(TOKEN, anything(), anything(), anything())).thenResolve(
                REDIRECT_CARD_URL
            );

            await request(app)
                .get(PAY_BY_ACCOUNT_CHANGE_PAYMENT_TYPE_URI)
                .expect(StatusCodes.MOVED_TEMPORARILY)
                .expect("Location", REDIRECT_CARD_URL);

            const sessionCaptor: ArgCaptor2<Request, DissolutionSession> = capture<Request, DissolutionSession>(
                sessionService.setDissolutionSession
            );
            const updatedSession: DissolutionSession = sessionCaptor.last()[1];

            assert.equal(updatedSession.paymentType, PaymentType.CREDIT_DEBIT_CARD);
            assert.isDefined(updatedSession.paymentStateUUID);
        });

        it("should redirect to pay by card without closing the transaction", async () => {
            dissolutionSession.transactionId = "transaction-id";
            const app: Application = initApp();
            const redirectUrl = "http://card-payment-ui-url";
            when(
                paymentService.generatePaymentURL(
                    TOKEN,
                    dissolutionGetResponse.application_reference,
                    anything(),
                    anything()
                )
            ).thenResolve(redirectUrl);

            await request(app)
                .get(PAY_BY_ACCOUNT_CHANGE_PAYMENT_TYPE_URI)
                .expect(StatusCodes.MOVED_TEMPORARILY)
                .expect("Location", redirectUrl);

            verify(transactionService.closeTransaction(anything(), anything())).never();
            verify(
                paymentService.generatePaymentURL(
                    TOKEN,
                    dissolutionGetResponse.application_reference,
                    anything(),
                    anything()
                )
            ).once();
        });

        describe("transaction model dissolution", () => {
            const TRANSACTION_ID = "tx-123";

            beforeEach(() => {
                dissolutionGetResponse.transaction_id = TRANSACTION_ID;
            });

            it("should redirect to the search company page if the transaction has been closed", async () => {
                when(transactionService.isTransactionPaid(TOKEN, TRANSACTION_ID)).thenResolve(true);

                await request(initApp())
                    .get(PAY_BY_ACCOUNT_DETAILS_URI)
                    .expect(StatusCodes.MOVED_TEMPORARILY)
                    .expect("Location", SEARCH_COMPANY_URI);
            });

            it("should reconcile transaction state for an account payment with an unclosed transaction and redirect to the search company page", async () => {
                dissolutionGetResponse.payment_method = PaymentMethod.ACCOUNT;
                when(transactionService.isTransactionPaid(TOKEN, TRANSACTION_ID)).thenResolve(false);
                when(transactionService.closeTransaction(TOKEN, TRANSACTION_ID)).thenResolve(undefined);

                await request(initApp())
                    .get(PAY_BY_ACCOUNT_DETAILS_URI)
                    .expect(StatusCodes.MOVED_TEMPORARILY)
                    .expect("Location", SEARCH_COMPANY_URI);

                verify(transactionService.closeTransaction(TOKEN, TRANSACTION_ID)).once();
            });

            it("should render the pay by account details page if the transaction is closed pending payment", async () => {
                when(transactionService.isTransactionPaid(TOKEN, TRANSACTION_ID)).thenResolve(false);

                const res = await request(initApp()).get(PAY_BY_ACCOUNT_DETAILS_URI).expect(StatusCodes.OK);

                assert.isTrue(new HtmlAssertHelper(res.text).hasText("h1", "Enter your details to pay by account"));
            });

            it("should prevent pay by card once the transaction has been closed", async () => {
                when(transactionService.isTransactionPaid(TOKEN, TRANSACTION_ID)).thenResolve(true);

                await request(initApp())
                    .get(PAY_BY_ACCOUNT_CHANGE_PAYMENT_TYPE_URI)
                    .expect(StatusCodes.MOVED_TEMPORARILY)
                    .expect("Location", SEARCH_COMPANY_URI);

                verify(transactionService.closeTransaction(anything(), anything())).never();
                verify(sessionService.setDissolutionSession(anything(), anything())).never();
            });

            it("should change to pay by card by closing the transaction and starting a transaction payment session", async () => {
                const paymentSessionUrl = "http://payments-api/payments";
                const redirectUrl = "http://card-payment-ui-url";
                when(transactionService.isTransactionPaid(TOKEN, TRANSACTION_ID)).thenResolve(false);
                when(transactionService.closeTransaction(TOKEN, TRANSACTION_ID)).thenResolve(paymentSessionUrl);
                when(
                    paymentService.generateTransactionPaymentURL(
                        TOKEN,
                        paymentSessionUrl,
                        TRANSACTION_ID,
                        anything(),
                        anything()
                    )
                ).thenResolve(redirectUrl);

                await request(initApp())
                    .get(PAY_BY_ACCOUNT_CHANGE_PAYMENT_TYPE_URI)
                    .expect(StatusCodes.MOVED_TEMPORARILY)
                    .expect("Location", redirectUrl);

                verify(paymentService.generatePaymentURL(anything(), anything(), anything(), anything())).never();
                assert.equal(getSavedSession(sessionService).paymentType, PaymentType.CREDIT_DEBIT_CARD);
            });
        });
    });

    describe("POST request", () => {
        const ACCOUNT_NUMBER = "1234567890";
        const form: PayByAccountDetailsFormModel = generatePayByAccountDetailsForm();
        let dissolution: DissolutionGetResponse;
        let confirmation: DissolutionConfirmation;

        beforeEach(() => {
            dissolution = generateDissolutionGetResponse();
            dissolution.application_status = ApplicationStatus.PENDING_PAYMENT;
            confirmation = generateDissolutionConfirmation();

            when(sessionService.getAccessToken(anything())).thenReturn(TOKEN);
            when(dissolutionService.getDissolution(TOKEN, dissolutionSession)).thenResolve(dissolution);
            when(validator.validate(deepEqual(form), payByAccountDetailsSchema)).thenReturn(null);
            when(payByAccountService.getAccountNumber(deepEqual(form))).thenResolve(ACCOUNT_NUMBER);
            when(mapper.mapToDissolutionConfirmation(dissolution)).thenReturn(confirmation);
        });

        it("should re-render the view with an error if validation fails", async () => {
            const error: ValidationErrors = generateValidationError("presenterId", "Some presenter ID error");

            when(validator.validate(deepEqual(form), payByAccountDetailsSchema)).thenReturn(error);

            const app: Application = initApp();

            const res = await request(app).post(PAY_BY_ACCOUNT_DETAILS_URI).send(form).expect(StatusCodes.BAD_REQUEST);

            const htmlAssertHelper: HtmlAssertHelper = new HtmlAssertHelper(res.text);

            assert.isTrue(htmlAssertHelper.hasText("h1", "Enter your details to pay by account"));
            assert.isTrue(htmlAssertHelper.selectorExists(".govuk-error-summary"));
            assert.isTrue(htmlAssertHelper.containsText("#presenter-id-error", "Some presenter ID error"));
        });

        it("should re-render the view with an error if validation passes but account does not exist", async () => {
            when(payByAccountService.getAccountNumber(deepEqual(form))).thenResolve();

            const app: Application = initApp();

            const res = await request(app).post(PAY_BY_ACCOUNT_DETAILS_URI).send(form).expect(StatusCodes.BAD_REQUEST);

            const htmlAssertHelper: HtmlAssertHelper = new HtmlAssertHelper(res.text);

            assert.isTrue(htmlAssertHelper.hasText("h1", "Enter your details to pay by account"));
            assert.isTrue(htmlAssertHelper.selectorExists(".govuk-error-summary"));
            assert.isTrue(
                htmlAssertHelper.containsText(
                    "#presenter-auth-code-error",
                    "Your Presenter ID or Presenter authentication code is incorrect"
                )
            );
        });

        describe("legacy dissolution", () => {
            it("should record the account payment against the legacy payment endpoint and redirect to the confirmation screen", async () => {
                await request(initApp())
                    .post(PAY_BY_ACCOUNT_DETAILS_URI)
                    .send(form)
                    .expect(StatusCodes.MOVED_TEMPORARILY)
                    .expect("Location", VIEW_FINAL_CONFIRMATION_URI);

                verify(dissolutionService.addPayByAccountPaymentData(dissolutionSession, ACCOUNT_NUMBER)).once();
                verify(
                    dissolutionService.addTransactionPayByAccountPaymentData(
                        anything(),
                        anything(),
                        anything(),
                        anything()
                    )
                ).never();
                verify(transactionService.closeTransaction(anything(), anything())).never();

                const savedSession: DissolutionSession = getSavedSession(sessionService);
                assert.equal(savedSession.paymentType, PaymentType.ACCOUNT);
                assert.deepEqual(savedSession.confirmation, confirmation);
                assert.isUndefined(savedSession.transactionId);
            });

            it("should redirect to the search company page if the application has already been paid for", async () => {
                dissolution.application_status = ApplicationStatus.PAID;

                await request(initApp())
                    .post(PAY_BY_ACCOUNT_DETAILS_URI)
                    .send(form)
                    .expect(StatusCodes.MOVED_TEMPORARILY)
                    .expect("Location", SEARCH_COMPANY_URI);

                verify(payByAccountService.getAccountNumber(anything())).never();
                verify(dissolutionService.addPayByAccountPaymentData(anything(), anything())).never();
            });
        });

        describe("transaction model dissolution", () => {
            const TRANSACTION_ID = "tx-123";

            beforeEach(() => {
                dissolution.transaction_id = TRANSACTION_ID;
                when(transactionService.isTransactionPaid(TOKEN, TRANSACTION_ID)).thenResolve(false);
                when(transactionService.closeTransaction(TOKEN, TRANSACTION_ID)).thenResolve(undefined);
            });

            it("should record the account payment, then close the transaction and redirect to the confirmation screen", async () => {
                await request(initApp())
                    .post(PAY_BY_ACCOUNT_DETAILS_URI)
                    .send(form)
                    .expect(StatusCodes.MOVED_TEMPORARILY)
                    .expect("Location", VIEW_FINAL_CONFIRMATION_URI);

                verify(
                    dissolutionService.addTransactionPayByAccountPaymentData(
                        anything(),
                        dissolution.company_number,
                        TRANSACTION_ID,
                        ACCOUNT_NUMBER
                    )
                ).calledBefore(transactionService.closeTransaction(TOKEN, TRANSACTION_ID));
                verify(transactionService.closeTransaction(TOKEN, TRANSACTION_ID)).once();
                verify(dissolutionService.addPayByAccountPaymentData(anything(), anything())).never();

                const savedSession: DissolutionSession = getSavedSession(sessionService);
                assert.equal(savedSession.paymentType, PaymentType.ACCOUNT);
                assert.equal(savedSession.transactionId, TRANSACTION_ID);
                assert.deepEqual(savedSession.confirmation, confirmation);
            });

            it("should not allow paying again once the transaction has been closed", async () => {
                when(transactionService.isTransactionPaid(TOKEN, TRANSACTION_ID)).thenResolve(true);

                await request(initApp())
                    .post(PAY_BY_ACCOUNT_DETAILS_URI)
                    .send(form)
                    .expect(StatusCodes.MOVED_TEMPORARILY)
                    .expect("Location", SEARCH_COMPANY_URI);

                verify(payByAccountService.getAccountNumber(anything())).never();
                verify(
                    dissolutionService.addTransactionPayByAccountPaymentData(
                        anything(),
                        anything(),
                        anything(),
                        anything()
                    )
                ).never();
                verify(transactionService.closeTransaction(anything(), anything())).never();
            });

            it("should return an error if the transaction still requires payment after paying by account", async () => {
                when(transactionService.closeTransaction(TOKEN, TRANSACTION_ID)).thenResolve(
                    "http://payments-api/payments"
                );

                await request(initApp())
                    .post(PAY_BY_ACCOUNT_DETAILS_URI)
                    .send(form)
                    .expect(StatusCodes.INTERNAL_SERVER_ERROR);

                verify(sessionService.setDissolutionSession(anything(), anything())).never();
            });

            it("should not close the transaction if recording the account payment fails", async () => {
                when(
                    dissolutionService.addTransactionPayByAccountPaymentData(
                        anything(),
                        anything(),
                        anything(),
                        anything()
                    )
                ).thenReject(new Error("Bad request"));

                await request(initApp())
                    .post(PAY_BY_ACCOUNT_DETAILS_URI)
                    .send(form)
                    .expect(StatusCodes.INTERNAL_SERVER_ERROR);

                verify(transactionService.closeTransaction(anything(), anything())).never();
            });
        });
    });
});
