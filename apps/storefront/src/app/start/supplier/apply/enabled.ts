// DX-P supplier applications are a proof feature, not a production one: without this flag there is no form, no Apply
// button and no submit handler. The backend also requires its marked disposable database.
export const supplierApplicationsEnabled = () => process.env.MERQLOOM_SUPPLIER_APPLICATION_PROOF === 'yes'
