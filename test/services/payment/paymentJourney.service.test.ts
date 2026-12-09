import ApplicationLogger from "@companieshouse/structured-logging-node/lib/ApplicationLogger";
import { assert } from "chai";
import { anything, instance, mock, verify, when } from "ts-mockito";

import ApplicationStatus from "app/models/dto/applicationStatus.enum";
import DissolutionGetResponse from "app/models/dto/dissolutionGetResponse";
import PaymentSummary from "app/models/dto/paymentSummary";
import DissolutionService from "app/services/dissolution/dissolution.service";
import PaymentService from "app/services/payment/payment.service";
import PaymentJourneyService from "app/services/payment/paymentJourney.service";
import TransactionService from "app/services/transaction/transaction.service";

import { generateDissolutionGetResponse } from "test/fixtures/dissolutionApi.fixtures";
import { generatePaymentSummary } from "test/fixtures/payment.fixtures";
import { TOKEN } from "test/fixtures/session.fixtures";

describe("PaymentJourneyService", () => {
    const TRANSACTION_ID = "tx-123";
    const PAYMENT_STATE_UUID = "payment-state-uuid";
    const REDIRECT_URI = "http://chs/payment-callback";
    const PAYMENT_SESSION_URL = "http://payments/session";
    const PAYMENT_URL = "http://payments/card";

    let dissolutionService: DissolutionService;
    let paymentService: PaymentService;
    let transactionService: TransactionService;
    let service: PaymentJourneyService;

    let dissolution: DissolutionGetResponse;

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

    describe("isAlreadyPaid", () => {
        it("should use the application status for a legacy dissolution", async () => {
            dissolution.application_status = ApplicationStatus.PAID;

            assert.isTrue(await service.isAlreadyPaid(TOKEN, dissolution));
            verify(transactionService.isTransactionPaid(anything(), anything())).never();
        });

        it("should use the transaction status for a transaction model dissolution", async () => {
            dissolution.transaction_id = TRANSACTION_ID;
            dissolution.application_status = ApplicationStatus.PAID;
            when(transactionService.isTransactionPaid(TOKEN, TRANSACTION_ID)).thenResolve(false);

            assert.isFalse(await service.isAlreadyPaid(TOKEN, dissolution));
            verify(transactionService.closeTransaction(anything(), anything())).never();
        });
    });
});
