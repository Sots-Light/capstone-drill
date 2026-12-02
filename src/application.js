import { createMemoryRepository } from "./repositories/memory.js";
import { createBookingService } from "./services/bookingService.js";
import { createEventService } from "./services/eventService.js";
import { createMockPaymentGateway } from "./lib/mockPaymentGateway.js";
import { createApiRouter } from "./http/apiRoutes.js";
import { createApp } from "./http/app.js";
import { createAuthService } from "./services/authService.js";
import { createWaitlistService } from "./services/waitlistService.js";
import { createMaintenanceService } from "./services/maintenanceService.js";
import { createClock } from "./lib/clock.js";

export function createApplication({
  repository = createMemoryRepository(),
  paymentGateway = createMockPaymentGateway(),
  publicDir,
  tokenSecret = process.env.TOKEN_SECRET,
  clock = createClock(),
} = {}) {
  const authService = createAuthService(repository, tokenSecret);
  const eventService = createEventService(repository);
  const bookingService = createBookingService(repository, paymentGateway, { clock });
  const waitlistService = createWaitlistService(repository, { clock });
  const maintenanceService = createMaintenanceService(bookingService, waitlistService);
  const router = createApiRouter({
    authService,
    eventService,
    bookingService,
    waitlistService,
    tokenSecret,
  });
  const server = createApp(publicDir === undefined ? { router } : { router, publicDir });
  return { server, repository, authService, bookingService, waitlistService, maintenanceService };
}
