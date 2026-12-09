import ApplicationLogger from "@companieshouse/structured-logging-node/lib/ApplicationLogger";
import { assert } from "chai";
import { anything, instance, mock, verify, when } from "ts-mockito";

import ApplicationStatus from "app/models/dto/applicationStatus.enum";
import DissolutionGetResponse from "app/models/dto/dissolutionGetResponse";
import PaymentMethod from "app/models/dto/paymentMethod.enum";
import PaymentSummary from "app/models/dto/paymentSummary";
import DissolutionSession from "app/models/session/dissolutionSession.model";
import DissolutionService from "app/services/dissolution/dissolution.service";
import PaymentService from "app/services/payment/payment.service";
import PaymentJourneyService from "app/services/payment/paymentJourney.service";
import TransactionService from "app/services/transaction/transaction.service";

import { generateDissolutionGetResponse } from "test/fixtures/dissolutionApi.fixtures";
import { generatePaymentSummary } from "test/fixtures/payment.fixtures";
import { generateDissolutionSession, TOKEN } from "test/fixtures/session.fixtures";
import { SEARCH_COMPANY_URI } from "app/paths";

describe("PaymentJourneyService", () => {
    const TRANSACTION_ID = "tx-123";
    const ACCOUNT_NUMBER = "1234567890";
    const PAYMENT_STATE_UUID = "payment-state-uuid";
    const REDIRECT_URI = "http://chs/payment-callback";
    const PAYMENT_SESSION_URL = "http://payments/session";
    const PAYMENT_URL = "http://payments/card";

    let dissolutionService: DissolutionService;
    let paymentService: PaymentService;
    let transactionService: TransactionService;
    let service: PaymentJourneyService;

    let dissolution: DissolutionGetResponse;
    let dissolutionSession: DissolutionSession;

    beforeEach(() => {
        dissolutionService = mock(DissolutionService);
        paymentService = mock(PaymentService);
        transactionService = mock(TransactionService);
        service = new PaymentJourneyService(
            instance(dissolutionService),
            instance(paymentService),
            instance(transactionService),
            instance(mock(ApplicationLogger))
        );

        dissolution = generateDissolutionGetResponse();
        dissolutionSession = generateDissolutionSession();
    });

    describe("payByAccount", () => {
        it("should use the legacy payment endpoint for a legacy dissolution", async () => {
            await service.payByAccount(TOKEN, dissolution, dissolutionSession, ACCOUNT_NUMBER);

            verify(dissolutionService.addPayByAccountPaymentData(dissolutionSession, ACCOUNT_NUMBER)).once();
            verify(transactionService.closeTransaction(anything(), anything())).never();
        });

        it("should record the account payment then close a closed pending payment transaction", async () => {
            dissolution.transaction_id = TRANSACTION_ID;
            when(transactionService.closeTransaction(TOKEN, TRANSACTION_ID)).thenResolve(undefined);

            await service.payByAccount(TOKEN, dissolution, dissolutionSession, ACCOUNT_NUMBER);

            verify(
                dissolutionService.addTransactionPayByAccountPaymentData(
                    TOKEN,
                    dissolution.company_number,
                    TRANSACTION_ID,
                    ACCOUNT_NUMBER
                )
            ).calledBefore(transactionService.closeTransaction(TOKEN, TRANSACTION_ID));
            verify(dissolutionService.addPayByAccountPaymentData(anything(), anything())).never();
        });

        it("should reject if the transaction still requires payment after closing", async () => {
            dissolution.transaction_id = TRANSACTION_ID;
            when(transactionService.closeTransaction(TOKEN, TRANSACTION_ID)).thenResolve("http://payments-api");

            try {
                await service.payByAccount(TOKEN, dissolution, dissolutionSession, ACCOUNT_NUMBER);
                assert.fail();
            } catch (err: any) {
                assert.include(err.message, "still requires payment");
            }
        });
    });

    describe("getPaymentSummary", () => {
        it("should use the application reference for a legacy dissolution", async () => {
            const summary: PaymentSummary = generatePaymentSummary();
            when(dissolutionService.getDissolutionPaymentSummary(dissolution.application_reference)).thenResolve(
                summary
            );

            assert.equal(await service.getPaymentSummary(dissolution), summary);
        });

        it("should use the company details for a transaction model dissolution", async () => {
            const summary: PaymentSummary = generatePaymentSummary();
            dissolution.transaction_id = TRANSACTION_ID;
            when(
                dissolutionService.getTransactionDissolutionPaymentSummary(
                    dissolution.company_number,
                    dissolution.company_name
                )
            ).thenReturn(summary);

            assert.equal(await service.getPaymentSummary(dissolution), summary);
            verify(dissolutionService.getDissolutionPaymentSummary(anything())).never();
        });
    });

    describe("startCardPayment", () => {
        it("should generate a legacy payment URL for a legacy dissolution", async () => {
            when(
                paymentService.generatePaymentURL(
                    TOKEN,
                    dissolution.application_reference,
                    PAYMENT_STATE_UUID,
                    REDIRECT_URI
                )
            ).thenResolve(PAYMENT_URL);

            assert.equal(
                await service.startCardPayment(TOKEN, dissolution, PAYMENT_STATE_UUID, REDIRECT_URI),
                PAYMENT_URL
            );
            verify(transactionService.closeTransaction(anything(), anything())).never();
        });

        it("should close the transaction and generate a transaction payment URL for a transaction model dissolution", async () => {
            dissolution.transaction_id = TRANSACTION_ID;
            when(transactionService.closeTransaction(TOKEN, TRANSACTION_ID)).thenResolve(PAYMENT_SESSION_URL);
            when(
                paymentService.generateTransactionPaymentURL(
                    TOKEN,
                    PAYMENT_SESSION_URL,
                    TRANSACTION_ID,
                    PAYMENT_STATE_UUID,
                    REDIRECT_URI
                )
            ).thenResolve(PAYMENT_URL);

            assert.equal(
                await service.startCardPayment(TOKEN, dissolution, PAYMENT_STATE_UUID, REDIRECT_URI),
                PAYMENT_URL
            );
        });

        it("should return undefined if the transaction no longer requires payment", async () => {
            dissolution.transaction_id = TRANSACTION_ID;
            when(transactionService.closeTransaction(TOKEN, TRANSACTION_ID)).thenResolve(undefined);

            assert.isUndefined(await service.startCardPayment(TOKEN, dissolution, PAYMENT_STATE_UUID, REDIRECT_URI));
            verify(
                paymentService.generateTransactionPaymentURL(anything(), anything(), anything(), anything(), anything())
            ).never();
        });
    });

    describe("reconcilePaymentState", () => {
        describe("legacy dissolution", () => {
            beforeEach(() => {
                dissolution.transaction_id = undefined;
            });

            it("should return redirect url when the application status is PAID for a legacy dissolution", async () => {
                dissolution.application_status = ApplicationStatus.PAID;

                const paymentState = await service.reconcilePaymentState(TOKEN, dissolution);

                assert.equal(paymentState, SEARCH_COMPANY_URI);
                verify(transactionService.isTransactionPaid(anything(), anything())).never();
            });

            it("should not redirect when the application status is not PAID for a legacy dissolution", async () => {
                dissolution.application_status = ApplicationStatus.PENDING_PAYMENT;

                const paymentState = await service.reconcilePaymentState(TOKEN, dissolution);

                assert.isUndefined(paymentState);
                verify(transactionService.isTransactionPaid(anything(), anything())).never();
            });
        });
        describe("transaction model dissolution", () => {
            beforeEach(() => {
                dissolution.transaction_id = TRANSACTION_ID;
            });

            it("should not close the transaction when user has already paid", async () => {
                when(transactionService.isTransactionPaid(TOKEN, TRANSACTION_ID)).thenResolve(true);

                const paymentState = await service.reconcilePaymentState(TOKEN, dissolution);

                assert.equal(paymentState, SEARCH_COMPANY_URI);
                verify(transactionService.isTransactionPaid(anything(), TRANSACTION_ID)).once();
                verify(transactionService.closeTransaction(anything(), anything())).never();
            });

            it("should not close the transaction when credit card payment hasn't been made", async () => {
                dissolution.payment_method = undefined;
                when(transactionService.isTransactionPaid(TOKEN, TRANSACTION_ID)).thenResolve(false);

                const paymentState = await service.reconcilePaymentState(TOKEN, dissolution);

                assert.isUndefined(paymentState);
                verify(transactionService.isTransactionPaid(anything(), TRANSACTION_ID)).once();
                verify(transactionService.closeTransaction(anything(), anything())).never();
            });

            it("should not close the transaction when account payment hasn't been made", async () => {
                dissolution.payment_method = undefined;
                when(transactionService.isTransactionPaid(TOKEN, TRANSACTION_ID)).thenResolve(false);

                const paymentState = await service.reconcilePaymentState(TOKEN, dissolution);

                assert.isUndefined(paymentState);
                verify(transactionService.isTransactionPaid(anything(), TRANSACTION_ID)).once();
                verify(transactionService.closeTransaction(anything(), anything())).never();
            });

            it("should close the transaction if an account payment was recorded but the transaction was not closed", async () => {
                dissolution.payment_method = PaymentMethod.ACCOUNT;
                when(transactionService.isTransactionPaid(TOKEN, TRANSACTION_ID)).thenResolve(false);
                when(transactionService.closeTransaction(TOKEN, TRANSACTION_ID)).thenResolve();

                const paymentState = await service.reconcilePaymentState(TOKEN, dissolution);

                assert.equal(paymentState, SEARCH_COMPANY_URI);
                verify(transactionService.isTransactionPaid(anything(), TRANSACTION_ID)).once();
                verify(transactionService.closeTransaction(TOKEN, TRANSACTION_ID)).once();
            });
        });
    });
});
