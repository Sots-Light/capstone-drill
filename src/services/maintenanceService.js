export function createMaintenanceService(bookingService, waitlistService) {
  return {
    async run() {
      const expiredOffers = await waitlistService.expireOffers();
      const expiredBookings = await bookingService.expirePendingBookings();
      return {
        offers: [...expiredOffers, ...expiredBookings.offers],
        cancelledBookings: expiredBookings.cancelled,
      };
    },
  };
}
