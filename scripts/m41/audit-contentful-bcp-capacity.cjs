'use strict';
const { auditRecoveryCapacity } = require('./contentful-bcp.cjs');

auditRecoveryCapacity(process.env).then(receipt => {
    console.log(JSON.stringify(receipt));
}).catch(error => {
    const http = /HTTP ([1-5]\d{2}); (GET) (entries|assets); code=([A-Za-z0-9_-]{1,80})/.exec(error.message);
    console.log(JSON.stringify({
        status: 'BCP_CAPACITY_INVENTORY_UNAVAILABLE',
        httpStatus: http ? Number(http[1]) : null,
        operation: http ? 'GET_' + http[3].toUpperCase() : 'GET_CAPACITY_INVENTORY',
    }));
    process.exitCode = 1;
});
