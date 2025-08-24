const mongoose = require('mongoose');

const eventSchema = new mongoose.Schema({
    title: {
        type: String,
        required: [true, 'Please provide event title'],
        trim: true
    },
    type: {
        type: String,
        required: [true, 'Please provide event type'],
        enum: ['corporate', 'wedding', 'birthday', 'conference', 'other']
    },
    date: {
        type: Date,
        required: [true, 'Please provide event date']
    },
    location: {
        type: String,
        required: [true, 'Please provide event location']
    },
    capacity: {
        type: Number,
        required: [true, 'Please provide event capacity'],
        min: [1, 'Capacity must be at least 1']
    },
    budget: {
        type: Number,
        required: [true, 'Please provide event budget'],
        min: [0, 'Budget cannot be negative']
    },
    description: {
        type: String,
        required: [true, 'Please provide event description']
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    invitedUsers: [{
        name: {
            type: String,
            required: true
        },
        phone: {
            type: String,
            required: true,
            match: [/^\d{10}$/, 'Phone number must be 10 digits']
        },
        rsvp: {
            type: String,
            enum: ['pending', 'yes', 'no'],
            default: 'pending'
        }
    }],
    createdAt: {
        type: Date,
        default: Date.now
    },
    venueDetails: {
        name: String,
        image: String,
        capacity: Number,
        price: String,
        features: String,
        location: String
    }
}, {
    timestamps: true
});

const Event = mongoose.model('Event', eventSchema);
module.exports = Event; 